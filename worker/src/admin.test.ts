import { describe, expect, it } from 'vitest';
import type { VerifyJwt } from './access.ts';
import { handleAdmin } from './admin.ts';
import type { Env } from './env.ts';
import worker from './index.ts';
import { fakeEnv } from './testing.ts';
import { defaultState } from '../../src/state';
import { loadPresets } from './presets.ts';
import { listTokens } from './tokens.ts';

const ORIGIN = 'https://glass.test';
const TEAM = 'https://team.cloudflareaccess.com';
const AUD = 'aud-tag';

/** Accepts the JWT "good" and nothing else, and records what it was asked. */
function fakeVerify(): VerifyJwt & { calls: [string, string, string][] } {
  const calls: [string, string, string][] = [];
  const verify = (async (jwt: string, teamDomain: string, aud: string) => {
    calls.push([jwt, teamDomain, aud]);
    if (jwt !== 'good') throw new Error('bad signature');
    return { email: 'owner@example.test' };
  }) as VerifyJwt & { calls: [string, string, string][] };
  verify.calls = calls;
  return verify;
}

const configured = (over: Partial<Env> = {}) => fakeEnv({ ACCESS_TEAM_DOMAIN: TEAM, ACCESS_AUD: AUD, ...over });

interface Options {
  method?: string;
  jwt?: string | null;
  body?: unknown;
  headers?: Record<string, string>;
}

/** A request as the developer page would send it, unless told otherwise. */
function request(path: string, { method = 'GET', jwt = 'good', body, headers }: Options = {}): Request {
  const h: Record<string, string> = {};
  if (jwt !== null) h['Cf-Access-Jwt-Assertion'] = jwt;
  if (method !== 'GET') Object.assign(h, { 'X-Glass-Studio': '1', Origin: ORIGIN });
  if (body !== undefined) h['Content-Type'] = 'application/json';
  return new Request(ORIGIN + path, { method, headers: { ...h, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
}

const ALL: [string, Options][] = [
  ['/developer', {}],
  ['/developer.html', {}],
  ['/api/admin/me', {}],
  ['/api/admin/tokens', {}],
  ['/api/admin/tokens', { method: 'POST', body: { name: 'x' } }],
  ['/api/admin/tokens/000000000000', { method: 'DELETE' }],
];

describe('the Access check', () => {
  it('with Access not configured everything is 403', async () => {
    for (const env of [fakeEnv({ ACCESS_TEAM_DOMAIN: TEAM }), fakeEnv({ ACCESS_AUD: AUD }), fakeEnv(), fakeEnv({ ACCESS_TEAM_DOMAIN: '', ACCESS_AUD: '' })]) {
      const verify = fakeVerify();
      for (const [path, options] of ALL) {
        const res = await handleAdmin(request(path, options), env, verify);
        expect(res.status, `${options.method ?? 'GET'} ${path}`).toBe(403);
        expect(await res.text()).toBe('Forbidden');
      }
      expect(verify.calls).toHaveLength(0);
      expect(await listTokens(env.KV)).toEqual([]);
    }
  });

  it('no Access header is 403', async () => {
    const verify = fakeVerify();
    for (const [path, options] of ALL) expect((await handleAdmin(request(path, { ...options, jwt: null }), configured(), verify)).status).toBe(403);
    expect(verify.calls).toHaveLength(0);
  });

  it('a header that fails the check is 403', async () => {
    const env = configured();
    for (const [path, options] of ALL) expect((await handleAdmin(request(path, { ...options, jwt: 'forged' }), env, fakeVerify())).status).toBe(403);
    expect(await listTokens(env.KV)).toEqual([]);
  });

  it('a verified header with no email is 403', async () => {
    const res = await handleAdmin(request('/api/admin/me'), configured(), async () => ({}));
    expect(res.status).toBe(403);
  });

  it('the check is given the configured team domain and audience', async () => {
    const verify = fakeVerify();
    await handleAdmin(request('/api/admin/me'), configured({ ACCESS_TEAM_DOMAIN: `${TEAM}/` }), verify);
    expect(verify.calls).toEqual([['good', TEAM, AUD]]);
  });

  it('the Worker never trusts the default check to be skipped', async () => {
    // Through the real route, with the real verifier, a made-up header fails closed.
    const ctx = {} as ExecutionContext;
    const res = await worker.fetch(request('/api/admin/me', { jwt: 'not.a.jwt' }), configured(), ctx);
    expect(res.status).toBe(403);
    expect((await worker.fetch(request('/developer', { jwt: null }), configured(), ctx)).status).toBe(403);
  });
});

describe('the admin API', () => {
  it('me returns the signed-in email', async () => {
    const res = await handleAdmin(request('/api/admin/me'), configured(), fakeVerify());
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ email: 'owner@example.test' });
  });

  it('creating a token returns it once', async () => {
    const env = configured();
    const made = await handleAdmin(request('/api/admin/tokens', { method: 'POST', body: { name: 'MediaPlex' } }), env, fakeVerify());
    expect(made.status).toBe(201);
    const { token, record } = (await made.json()) as { token: string; record: { id: string; name: string } };
    expect(token).toMatch(/^gs_/);
    const listed = await handleAdmin(request('/api/admin/tokens'), env, fakeVerify());
    const body = await listed.text();
    expect(JSON.parse(body).tokens).toEqual([{ id: record.id, name: 'MediaPlex', created: expect.any(String), lastUsed: null }]);
    expect(body).not.toContain(token);
    expect(body).not.toContain(token.slice(3));
  });

  it('a bad name is a 400 with the reason', async () => {
    const env = configured();
    for (const body of [{ name: '' }, { name: 'x'.repeat(61) }, {}, { name: 5 }, null, []]) {
      const res = await handleAdmin(request('/api/admin/tokens', { method: 'POST', body }), env, fakeVerify());
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(await res.json()).toEqual({ error: 'Give the token a name of 1 to 60 characters.' });
    }
    const broken = new Request(`${ORIGIN}/api/admin/tokens`, { method: 'POST', headers: { 'Cf-Access-Jwt-Assertion': 'good', 'X-Glass-Studio': '1', Origin: ORIGIN, 'Content-Type': 'application/json' }, body: '{not json' });
    expect((await handleAdmin(broken, env, fakeVerify())).status).toBe(400);
    expect(await listTokens(env.KV)).toEqual([]);
  });

  it('a change without the custom header, from another origin, or without JSON is 403', async () => {
    const env = configured();
    const post = (headers: Record<string, string>) => handleAdmin(request('/api/admin/tokens', { method: 'POST', body: { name: 'x' }, headers }), env, fakeVerify());
    expect((await post({ 'X-Glass-Studio': '' })).status).toBe(403);
    expect((await post({ Origin: 'https://evil.test' })).status).toBe(403);
    expect((await post({ Origin: '' })).status).toBe(403);
    expect((await post({ 'Content-Type': 'text/plain' })).status).toBe(403);
    const made = await handleAdmin(request('/api/admin/tokens', { method: 'POST', body: { name: 'Real' } }), env, fakeVerify());
    const { record } = (await made.json()) as { record: { id: string } };
    const del = (headers: Record<string, string>) => handleAdmin(request(`/api/admin/tokens/${record.id}`, { method: 'DELETE', headers }), env, fakeVerify());
    expect((await del({ 'X-Glass-Studio': '' })).status).toBe(403);
    expect((await del({ Origin: 'https://evil.test' })).status).toBe(403);
    expect((await listTokens(env.KV)).map((t) => t.name)).toEqual(['Real']);
  });

  it('revoking removes it from the list', async () => {
    const env = configured();
    const made = await handleAdmin(request('/api/admin/tokens', { method: 'POST', body: { name: 'Gone' } }), env, fakeVerify());
    const { record } = (await made.json()) as { record: { id: string } };
    const res = await handleAdmin(request(`/api/admin/tokens/${record.id}`, { method: 'DELETE' }), env, fakeVerify());
    expect(res.status).toBe(204);
    expect(await listTokens(env.KV)).toEqual([]);
  });

  it('revoking an unknown id is 404', async () => {
    for (const id of ['000000000000', 'x', '%2e%2e']) {
      expect((await handleAdmin(request(`/api/admin/tokens/${id}`, { method: 'DELETE' }), configured(), fakeVerify())).status, id).toBe(404);
    }
  });

  it('anything else under /api is 404, and a wrong method is 405', async () => {
    expect((await handleAdmin(request('/api/admin/nothing'), configured(), fakeVerify())).status).toBe(404);
    expect((await handleAdmin(request('/api/other'), configured(), fakeVerify())).status).toBe(404);
    expect((await handleAdmin(request('/api/admin/me', { method: 'DELETE' }), configured(), fakeVerify())).status).toBe(405);
  });

  it('the developer page is served only after the check', async () => {
    const asked: string[] = [];
    const env = configured({
      ASSETS: {
        fetch: async (r) => {
          asked.push(new URL(r.url).pathname);
          return new Response('developer page');
        },
      },
    });
    expect((await handleAdmin(request('/developer', { jwt: null }), env, fakeVerify())).status).toBe(403);
    expect((await handleAdmin(request('/developer', { jwt: 'forged' }), env, fakeVerify())).status).toBe(403);
    expect(asked).toEqual([]);
    const res = await handleAdmin(request('/developer'), env, fakeVerify());
    expect(await res.text()).toBe('developer page');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
    // The page shows a token once, so it may not be framed or load anything from elsewhere.
    expect(res.headers.get('X-Frame-Options')).toBe('DENY');
    expect(res.headers.get('Content-Security-Policy')).toBe("default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    expect(asked).toEqual(['/developer']);
    // The other spellings go to the one address, so the page's relative links resolve.
    for (const path of ['/developer/', '/developer.html']) {
      const moved = await handleAdmin(request(path), env, fakeVerify());
      expect(moved.status).toBe(302);
      expect(moved.headers.get('Location')).toBe('/developer');
      expect((await handleAdmin(request(path, { jwt: null }), env, fakeVerify())).status).toBe(403);
    }
    expect(asked).toEqual(['/developer']);
  });

  it('admin answers are never cached', async () => {
    const env = configured();
    const answers = [
      await handleAdmin(request('/api/admin/me'), env, fakeVerify()),
      await handleAdmin(request('/api/admin/tokens'), env, fakeVerify()),
      await handleAdmin(request('/api/admin/tokens', { method: 'POST', body: { name: 'x' } }), env, fakeVerify()),
      await handleAdmin(request('/api/admin/tokens', { method: 'POST', body: { name: '' } }), env, fakeVerify()),
      await handleAdmin(request('/api/admin/me', { jwt: null }), env, fakeVerify()),
    ];
    for (const res of answers) expect(res.headers.get('Cache-Control'), String(res.status)).toBe('no-store');
  });
});

describe('the preset API', () => {
  const state = (name: string, slatWidth = 20) => ({ ...defaultState(), name, glass: { ...defaultState().glass, slatWidth } });
  const put = (env: Env, slug: string, body: unknown, options: Options = {}) => handleAdmin(request(`/api/admin/presets/${slug}`, { method: 'PUT', body, ...options }), env, fakeVerify());

  it('presets list, read, write and delete behind Access', async () => {
    const env = configured();
    expect((await put(env, 'blog-cover', { state: state('Blog Cover', 31) })).status).toBe(204);
    const listed = await handleAdmin(request('/api/admin/presets'), env, fakeVerify());
    expect(await listed.json()).toEqual({ names: ['Blog Cover'] });
    expect(listed.headers.get('Cache-Control')).toBe('no-store');
    // Read by slug or by the name itself.
    for (const key of ['blog-cover', encodeURIComponent('Blog Cover')]) {
      const read = await handleAdmin(request(`/api/admin/presets/${key}`), env, fakeVerify());
      expect(read.status).toBe(200);
      expect(((await read.json()) as { name: string; glass: { slatWidth: number } }).glass.slatWidth).toBe(31);
    }
    expect((await handleAdmin(request('/api/admin/presets/nothing'), env, fakeVerify())).status).toBe(404);
    expect((await handleAdmin(request('/api/admin/presets/blog-cover', { method: 'DELETE' }), env, fakeVerify())).status).toBe(204);
    expect((await handleAdmin(request('/api/admin/presets/blog-cover', { method: 'DELETE' }), env, fakeVerify())).status).toBe(404);
    expect(await loadPresets(env.LIBRARY)).toEqual({});
    // And none of it without Access.
    for (const [path, options] of [['/api/admin/presets', {}], ['/api/admin/presets/x', {}], ['/api/admin/presets/x', { method: 'DELETE' }]] as [string, Options][]) {
      expect((await handleAdmin(request(path, { ...options, jwt: null }), env, fakeVerify())).status).toBe(403);
    }
    expect((await put(env, 'x', { state: state('x') }, { jwt: null })).status).toBe(403);
  });

  it('a second write needs overwrite, and says why', async () => {
    const env = configured();
    await put(env, 'a', { state: state('A', 10) });
    const again = await put(env, 'a', { state: state('A', 50) });
    expect(again.status).toBe(400);
    expect(await again.json()).toEqual({ error: 'A preset named "A" already exists. Pass overwrite to replace it.' });
    expect((await put(env, 'a', { state: state('A', 50), overwrite: true })).status).toBe(204);
    expect(((await loadPresets(env.LIBRARY)).A as { glass: { slatWidth: number } }).glass.slatWidth).toBe(50);
  });

  it('a write whose address and name disagree, or with no design, is 400', async () => {
    const env = configured();
    expect((await put(env, 'other', { state: state('Blog Cover') })).status).toBe(400);
    for (const body of [{}, { state: null }, { state: 'text' }, { state: [] }, { state: { name: 5 } }, null]) expect((await put(env, 'x', body)).status, JSON.stringify(body)).toBe(400);
    expect(await loadPresets(env.LIBRARY)).toEqual({});
  });

  it('a write without the custom header changes nothing', async () => {
    const env = configured();
    expect((await put(env, 'a', { state: state('A') }, { headers: { 'X-Glass-Studio': '' } })).status).toBe(403);
    expect((await put(env, 'a', { state: state('A') }, { headers: { Origin: 'https://evil.test' } })).status).toBe(403);
    await put(env, 'a', { state: state('A') });
    expect((await handleAdmin(request('/api/admin/presets/a', { method: 'DELETE', headers: { 'X-Glass-Studio': '' } }), env, fakeVerify())).status).toBe(403);
    expect(Object.keys(await loadPresets(env.LIBRARY))).toEqual(['A']);
  });
});
