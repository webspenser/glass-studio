import { StudioState, normalizeState } from './state';

/**
 * The studio's side of the cloud preset library. The library sits behind
 * Cloudflare Access, so these calls only work for someone signed in there;
 * for everyone else, and on a host with no server at all, every check simply
 * says "not signed in" and the studio carries on as a static site.
 *
 * Each function takes the fetch to use, so tests can stand in for the server.
 */

const UNREACHABLE = 'The cloud library could not be reached.';
const presetPath = (name: string) => `/api/admin/presets/${encodeURIComponent(name)}`;

/** Headers that mark a change as coming from this site (the server refuses changes without them). */
function changeHeaders(withBody: boolean): Record<string, string> {
  return withBody ? { 'X-Glass-Studio': '1', 'Content-Type': 'application/json' } : { 'X-Glass-Studio': '1' };
}

const isJson = (res: Response): boolean => (res.headers.get('Content-Type') ?? '').includes('application/json');

/** Call the library. Rejects with the server's own reason when it gives one. */
async function call(f: typeof fetch, path: string, init: RequestInit = {}): Promise<Response> {
  let res: Response;
  try {
    // A redirect means "go and sign in"; it is never followed from here.
    res = await f(path, { credentials: 'same-origin', cache: 'no-store', redirect: 'manual', ...init });
  } catch {
    throw new Error(UNREACHABLE);
  }
  if (res.ok) return res;
  let reason: unknown;
  if (isJson(res)) reason = ((await res.json().catch(() => null)) as { error?: unknown } | null)?.error;
  throw new Error(typeof reason === 'string' && reason ? reason : UNREACHABLE);
}

async function jsonOf(res: Response): Promise<unknown> {
  if (!isJson(res)) throw new Error(UNREACHABLE);
  return res.json().catch(() => {
    throw new Error(UNREACHABLE);
  });
}

/** True only when the server says who is signed in. Anything else, including an error, is false. */
export async function cloudSignedIn(f: typeof fetch = fetch): Promise<boolean> {
  try {
    const res = await f('/api/admin/me', { credentials: 'same-origin', cache: 'no-store', redirect: 'manual' });
    if (res.status !== 200 || !isJson(res)) return false;
    const body = (await res.json()) as { email?: unknown } | null;
    return typeof body?.email === 'string' && body.email.length > 0;
  } catch {
    return false;
  }
}

export async function cloudList(f: typeof fetch = fetch): Promise<string[]> {
  const body = (await jsonOf(await call(f, '/api/admin/presets'))) as { names?: unknown } | null;
  return Array.isArray(body?.names) ? body.names.filter((n): n is string => typeof n === 'string') : [];
}

/** What the library holds is treated like any design from outside: used only after normalizeState. */
export async function cloudGet(name: string, f: typeof fetch = fetch): Promise<StudioState> {
  return normalizeState(await jsonOf(await call(f, presetPath(name))));
}

export async function cloudSave(state: StudioState, overwrite: boolean, f: typeof fetch = fetch): Promise<void> {
  await call(f, presetPath(state.name), { method: 'PUT', headers: changeHeaders(true), body: JSON.stringify({ state, overwrite }) });
}

export async function cloudDelete(name: string, f: typeof fetch = fetch): Promise<void> {
  await call(f, presetPath(name), { method: 'DELETE', headers: changeHeaders(false) });
}
