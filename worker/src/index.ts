import { handleAdmin } from './admin.ts';
import type { Env } from './env.ts';
import { serveFile } from './files.ts';
import { handleMcp } from './mcp.ts';
import { isServerPath } from './routes.ts';

// The Durable Object class must be exported from the Worker's entry.
export { DesignCounter } from './limits.ts';
export { PresetLibrary } from './presets.ts';
import { bearerOf, checkToken } from './tokens.ts';

/**
 * The Worker in front of Glass Studio. The site itself stays static: any
 * path that is not a server path goes straight to the built assets, before
 * anything that could fail is touched.
 */
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (!isServerPath(pathname)) return env.ASSETS.fetch(request);
    // Deployed before its storage was created: say so rather than fail part-way.
    if (!env.KV || !env.FILES || !env.COUNTER || !env.LIBRARY) return new Response('The hosted server is not set up here yet.', { status: 503, headers: { 'Cache-Control': 'no-store' } });
    if (pathname === '/mcp') {
      return handleMcp(request, env, ctx, async (r) => {
        const token = await checkToken(env.KV, bearerOf(r), new Date());
        return token ? { tokenId: token.id } : null;
      });
    }
    if (pathname.startsWith('/files/')) {
      if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
      return serveFile(env.FILES, pathname);
    }
    // Everything left is the developer page or its API, all behind Cloudflare Access.
    return handleAdmin(request, env);
  },
};
