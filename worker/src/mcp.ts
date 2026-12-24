import { McpServer } from '@modelcontextprotocol/server';
import { createMcpHandler } from 'agents/mcp/server';
import type { Env } from './env.ts';
import { labRenderer } from './renderer.ts';
import { registerHostedTools } from './tools.ts';

/** Who is calling, or null when the request carries no valid token. */
export type Authorize = (request: Request) => Promise<{ tokenId: string } | null>;

const unauthorized = () => new Response('Unauthorized', { status: 401, headers: { 'WWW-Authenticate': 'Bearer' } });

/**
 * The MCP endpoint. Nothing about the server, not even its name, is given
 * to a request without a valid token. Each request gets its own server, so
 * no state is shared between callers.
 */
export async function handleMcp(request: Request, env: Env, ctx: ExecutionContext, authorize: Authorize): Promise<Response> {
  const who = await authorize(request);
  if (!who) return unauthorized();
  const origin = new URL(request.url).origin;
  const handler = createMcpHandler(
    () => {
      const server = new McpServer({ name: 'glass-studio', version: '1.0.0' });
      registerHostedTools(server, {
        origin,
        renderer: labRenderer(env.BROWSER),
        bucket: env.FILES,
        saved: async () => ({}),
        spend: async () => ({ ok: true }),
      });
      return server;
    },
    { route: '/mcp' },
  );
  return handler(request, env, ctx);
}

async function sha256(text: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

/** Compare without stopping at the first difference. */
function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

/**
 * The skeleton's only door: one token, set as the STAGING_TOKEN secret.
 * With no secret set, nothing is accepted.
 */
export function stagingAuthorize(env: Env): Authorize {
  return async (request) => {
    if (!env.STAGING_TOKEN) return null;
    const match = /^Bearer (\S+)$/.exec(request.headers.get('Authorization') ?? '');
    if (!match) return null;
    return sameBytes(await sha256(match[1]), await sha256(env.STAGING_TOKEN)) ? { tokenId: 'staging' } : null;
  };
}
