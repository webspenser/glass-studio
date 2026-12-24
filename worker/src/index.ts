import type { Env } from './env.ts';
import { serveFile } from './files.ts';
import { handleMcp, stagingAuthorize } from './mcp.ts';
import { isServerPath } from './routes.ts';

/**
 * The Worker in front of Glass Studio. The site itself stays static: any
 * path that is not a server path goes straight to the built assets, before
 * anything that could fail is touched.
 */
export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (!isServerPath(pathname)) return env.ASSETS.fetch(request);
    if (pathname === '/mcp') return handleMcp(request, env, ctx, stagingAuthorize(env));
    if (pathname.startsWith('/files/')) {
      if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { Allow: 'GET, HEAD' } });
      return serveFile(env.FILES, pathname);
    }
    return new Response('Not found', { status: 404 });
  },
};
