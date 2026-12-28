import { McpServer } from '@modelcontextprotocol/server';
import { createMcpHandler } from 'agents/mcp/server';
import type { Env } from './env.ts';
import { spend } from './limits.ts';
import { loadPresets, savePreset } from './presets.ts';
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
      const server = new McpServer({ name: 'glass-studio', title: 'Glass Studio', version: '1.0.0' });
      registerHostedTools(server, {
        origin,
        renderer: labRenderer(env.BROWSER),
        bucket: env.FILES,
        saved: () => loadPresets(env.LIBRARY),
        savePreset: (state, overwrite) => savePreset(env.LIBRARY, state, overwrite),
        spend: (n) => spend(env.COUNTER, who.tokenId, n, new Date()),
      });
      return server;
    },
    { route: '/mcp' },
  );
  return handler(request, env, ctx);
}
