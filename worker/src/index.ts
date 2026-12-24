import type { Env } from './env.ts';
import { isServerPath } from './routes.ts';

/**
 * The Worker in front of Glass Studio. The site itself stays static: any
 * path that is not a server path goes straight to the built assets, before
 * anything that could fail is touched.
 */
export default {
  async fetch(request: Request, env: Env, _ctx: ExecutionContext): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (!isServerPath(pathname)) return env.ASSETS.fetch(request);
    return new Response('Not found', { status: 404 });
  },
};
