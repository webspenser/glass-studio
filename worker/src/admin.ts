import { guardMutation, requireAccess } from './access.ts';
import type { VerifyJwt } from './access.ts';
import type { Env } from './env.ts';
import { deletePreset, getPreset, loadPresets, savePreset, slugName } from './presets.ts';
import { createToken, listTokens, revokeToken } from './tokens.ts';

/**
 * The developer page and the API behind it. Every path here is answered
 * only after the Access check, and every change only after the page check.
 */

const json = (body: unknown, status = 200): Response => Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const plain = (text: string, status: number, headers: Record<string, string> = {}): Response =>
  new Response(text, { status, headers: { 'Cache-Control': 'no-store', ...headers } });
const notFound = () => plain('Not found', 404);
const done = () => new Response(null, { status: 204, headers: { 'Cache-Control': 'no-store' } });
const wrongMethod = (allow: string) => plain('Method not allowed', 405, { Allow: allow });
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));

/** The JSON body of a request, or undefined when it is not JSON. */
async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json();
  } catch {
    return undefined;
  }
}

const DEVELOPER_PATHS = ['/developer', '/developer/', '/developer.html'];

export async function handleAdmin(request: Request, env: Env, verify?: VerifyJwt): Promise<Response> {
  const who = await requireAccess(request, env, verify);
  if (who instanceof Response) return who;
  const refused = guardMutation(request);
  if (refused) return refused;

  const { pathname } = new URL(request.url);
  const { method } = request;

  if (DEVELOPER_PATHS.includes(pathname)) {
    if (method !== 'GET' && method !== 'HEAD') return wrongMethod('GET, HEAD');
    // One address only, so the page's relative links to its script and styles resolve.
    if (pathname !== '/developer') return plain('', 302, { Location: '/developer' });
    const page = await env.ASSETS.fetch(new Request(new URL('/developer', request.url), { method, headers: request.headers }));
    const headers = new Headers(page.headers);
    headers.set('Cache-Control', 'no-store');
    // The page shows a token once, so it may not be framed or load anything from elsewhere.
    headers.set('X-Frame-Options', 'DENY');
    headers.set('Referrer-Policy', 'no-referrer');
    headers.set('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    return new Response(page.body, { status: page.status, headers });
  }

  if (pathname === '/api/admin/me') {
    if (method !== 'GET') return wrongMethod('GET');
    return json({ email: who.email });
  }

  if (pathname === '/api/admin/tokens') {
    if (method === 'GET') return json({ tokens: await listTokens(env.KV) });
    if (method !== 'POST') return wrongMethod('GET, POST');
    const body = (await readJson(request)) as { name?: unknown } | null | undefined;
    try {
      return json(await createToken(env.KV, (body?.name ?? '') as string, new Date()), 201);
    } catch (e) {
      return json({ error: message(e) }, 400);
    }
  }

  const tokenId = /^\/api\/admin\/tokens\/([^/]+)$/.exec(pathname);
  if (tokenId) {
    if (method !== 'DELETE') return wrongMethod('DELETE');
    return (await revokeToken(env.KV, tokenId[1])) ? done() : notFound();
  }

  if (pathname === '/api/admin/presets') {
    if (method !== 'GET') return wrongMethod('GET');
    return json({ names: Object.keys(await loadPresets(env.LIBRARY)) });
  }

  const presetKey = /^\/api\/admin\/presets\/([^/]+)$/.exec(pathname);
  if (presetKey) {
    // The last part of the address is a preset's name or its slug; both name the same preset.
    let name: string;
    try {
      name = decodeURIComponent(presetKey[1]);
    } catch {
      return notFound();
    }
    if (method === 'GET') {
      const preset = await getPreset(env.LIBRARY, name);
      return preset ? json(preset) : notFound();
    }
    if (method === 'DELETE') return (await deletePreset(env.LIBRARY, name)) ? done() : notFound();
    if (method !== 'PUT') return wrongMethod('GET, PUT, DELETE');
    const body = (await readJson(request)) as { state?: unknown; overwrite?: unknown } | null | undefined;
    const state = body?.state as { name?: unknown } | null | undefined;
    try {
      if (!state || typeof state !== 'object' || Array.isArray(state) || typeof state.name !== 'string') throw new Error('Give the design to save, with its name.');
      if (slugName(state.name) !== slugName(name)) throw new Error('The design’s name does not match the address it was sent to.');
      await savePreset(env.LIBRARY, state as { name: string }, body?.overwrite === true);
      return done();
    } catch (e) {
      return json({ error: message(e) }, 400);
    }
  }

  return notFound();
}
