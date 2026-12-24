import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from 'jose';
import { describe, expect, it } from 'vitest';
import { accessVerifier, guardMutation, requireAccess } from './access.ts';
import { fakeEnv } from './testing.ts';

const ORIGIN = 'https://glass.test';
const make = (method: string, headers: Record<string, string>, body?: string) => new Request(`${ORIGIN}/api/admin/tokens`, { method, headers, body });
const PAGE = { 'X-Glass-Studio': '1', Origin: ORIGIN };

describe('guardMutation', () => {
  it('lets reads through with no extra headers', () => {
    expect(guardMutation(make('GET', {}))).toBeNull();
    expect(guardMutation(make('HEAD', {}))).toBeNull();
  });

  it('lets a change from the page through', () => {
    expect(guardMutation(make('POST', { ...PAGE, 'Content-Type': 'application/json; charset=utf-8' }, '{}'))).toBeNull();
    expect(guardMutation(make('DELETE', PAGE))).toBeNull();
  });

  it('refuses a change that a plain form or another site could send', () => {
    const refused = (r: Request) => expect(guardMutation(r)?.status).toBe(403);
    refused(make('POST', { 'Content-Type': 'application/json' }, '{}'));
    refused(make('POST', { ...PAGE, Origin: 'null', 'Content-Type': 'application/json' }, '{}'));
    refused(make('POST', { ...PAGE, Origin: 'https://glass.test.evil.example', 'Content-Type': 'application/json' }, '{}'));
    refused(make('POST', { ...PAGE, 'Content-Type': 'application/x-www-form-urlencoded' }, 'name=x'));
    refused(make('POST', PAGE, '{}'));
    refused(make('DELETE', { Origin: ORIGIN }));
    refused(make('PUT', { 'X-Glass-Studio': '1' }));
  });
});

describe('the Access token check', () => {
  const TEAM = 'https://team.cloudflareaccess.test';
  const AUD = 'aud-of-this-app';

  async function setup() {
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const other = await generateKeyPair('RS256');
    const keys = createLocalJWKSet({ keys: [{ ...(await exportJWK(publicKey)), kid: 'k1', alg: 'RS256' }] });
    const verify = accessVerifier(() => keys);
    const sign = (claims: { iss?: string; aud?: string; email?: string; exp?: string }, key = privateKey) =>
      new SignJWT(claims.email === undefined ? {} : { email: claims.email })
        .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
        .setIssuer(claims.iss ?? TEAM)
        .setAudience(claims.aud ?? AUD)
        .setIssuedAt()
        .setExpirationTime(claims.exp ?? '5m')
        .sign(key);
    return { verify, sign, otherKey: other.privateKey };
  }

  it('accepts a token Access signed for this app and gives back the email', async () => {
    const { verify, sign } = await setup();
    expect(await verify(await sign({ email: 'owner@example.test' }), TEAM, AUD)).toEqual({ email: 'owner@example.test' });
  });

  it('refuses a token made for another Access app on the same team', async () => {
    const { verify, sign } = await setup();
    await expect(verify(await sign({ email: 'owner@example.test', aud: 'another-app' }), TEAM, AUD)).rejects.toThrow();
  });

  it('refuses a token from another team', async () => {
    const { verify, sign } = await setup();
    await expect(verify(await sign({ email: 'owner@example.test', iss: 'https://other.cloudflareaccess.test' }), TEAM, AUD)).rejects.toThrow();
  });

  it('refuses a token that has run out', async () => {
    const { verify, sign } = await setup();
    await expect(verify(await sign({ email: 'owner@example.test', exp: '-1m' }), TEAM, AUD)).rejects.toThrow();
  });

  it('refuses a token signed with a key Access does not publish', async () => {
    const { verify, sign, otherKey } = await setup();
    await expect(verify(await sign({ email: 'owner@example.test' }, otherKey), TEAM, AUD)).rejects.toThrow();
  });

  it('refuses an unsigned token', async () => {
    const { verify } = await setup();
    const part = (o: object) => btoa(JSON.stringify(o)).replace(/=+$/, '');
    const unsigned = `${part({ alg: 'none' })}.${part({ iss: TEAM, aud: AUD, email: 'owner@example.test', exp: 9_999_999_999 })}.`;
    await expect(verify(unsigned, TEAM, AUD)).rejects.toThrow();
  });

  it('a signed token with no email names nobody, so the request is refused', async () => {
    const { verify, sign } = await setup();
    const env = { ...fakeEnv(), ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD };
    const ask = async (jwt: string) => requireAccess(new Request('https://glass.test/api/admin/me', { headers: { 'Cf-Access-Jwt-Assertion': jwt } }), env, verify);
    expect(((await ask(await sign({}))) as Response).status).toBe(403);
    expect(await ask(await sign({ email: 'owner@example.test' }))).toEqual({ email: 'owner@example.test' });
  });
});
