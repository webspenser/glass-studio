import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import type { Env } from './env.ts';

/**
 * The developer page and its API sit behind Cloudflare Access. Access puts a
 * signed token on every request it lets through; the Worker checks that
 * token itself and never trusts that Access is switched on. Anything that
 * cannot be proven is refused: no configuration, no header, a bad signature.
 */

/** Check an Access token and give back who it names. Throws when it does not hold. */
export type VerifyJwt = (jwt: string, teamDomain: string, aud: string) => Promise<{ email?: string }>;

/** The keys a team's tokens are signed with. */
type KeySource = JWTVerifyGetKey;

/**
 * The check itself: signed by one of the team's keys, issued by the team,
 * meant for this app, and not run out. `keysFor` says where a team's keys
 * come from, so the check can be tested against keys made on the spot.
 */
export function accessVerifier(keysFor: (teamDomain: string) => KeySource): VerifyJwt {
  return async (jwt, teamDomain, aud) => {
    const { payload } = await jwtVerify(jwt, keysFor(teamDomain), { issuer: teamDomain, audience: aud });
    return { email: typeof payload.email === 'string' ? payload.email : undefined };
  };
}

const keySets = new Map<string, KeySource>();

/** The team's published keys, fetched once and kept. */
function publishedKeys(teamDomain: string): KeySource {
  let keys = keySets.get(teamDomain);
  if (!keys) {
    keys = createRemoteJWKSet(new URL(`${teamDomain}/cdn-cgi/access/certs`));
    keySets.set(teamDomain, keys);
  }
  return keys;
}

export const joseVerify: VerifyJwt = accessVerifier(publishedKeys);

/** The same answer whatever went wrong, so a caller learns nothing from it. */
export const forbidden = (): Response => new Response('Forbidden', { status: 403, headers: { 'Cache-Control': 'no-store' } });

export async function requireAccess(request: Request, env: Env, verify: VerifyJwt = joseVerify): Promise<{ email: string } | Response> {
  const teamDomain = (env.ACCESS_TEAM_DOMAIN ?? '').replace(/\/+$/, '');
  const aud = env.ACCESS_AUD ?? '';
  if (!teamDomain.startsWith('https://') || !aud) return forbidden();
  const jwt = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!jwt) return forbidden();
  try {
    const { email } = await verify(jwt, teamDomain, aud);
    return email ? { email } : forbidden();
  } catch {
    return forbidden();
  }
}

/**
 * A change must come from the developer page itself: a custom header and a
 * matching Origin, which another site cannot send with the visitor's Access
 * cookie, and JSON when there is a body.
 */
export function guardMutation(request: Request): Response | null {
  if (request.method === 'GET' || request.method === 'HEAD') return null;
  if (request.headers.get('X-Glass-Studio') !== '1') return forbidden();
  if (request.headers.get('Origin') !== new URL(request.url).origin) return forbidden();
  if (request.body && !(request.headers.get('Content-Type') ?? '').toLowerCase().startsWith('application/json')) return forbidden();
  return null;
}
