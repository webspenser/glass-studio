import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import worker from './index.ts';
import { SERVER_PATHS, isServerPath } from './routes.ts';
import { fakeEnv } from './testing.ts';

const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
const get = (path: string, env = fakeEnv()) => worker.fetch(new Request(`https://glass.test${path}`), env, ctx);

/** An object whose every property is a function that throws. */
const broken = <T>(): T =>
  new Proxy(
    {},
    {
      get: () => () => {
        throw new Error('binding is broken');
      },
    },
  ) as T;

describe('the site', () => {
  it('a site path is handed to the static assets untouched', async () => {
    expect(await (await get('/')).text()).toBe('site');
    expect(await (await get('/render')).text()).toBe('site');
  });

  it('a site path still works when every server binding is broken', async () => {
    const env = fakeEnv({ KV: broken(), FILES: broken(), BROWSER: broken(), COUNTER: broken(), LIBRARY: broken() });
    expect(await (await get('/', env)).text()).toBe('site');
    expect(await (await get('/render', env)).text()).toBe('site');
  });

  it('a Worker deployed before its storage exists says so, and still serves the site', async () => {
    // Production gets its KV and R2 bindings last; until then the server paths must not crash.
    const env = fakeEnv({ KV: undefined, FILES: undefined, COUNTER: undefined, LIBRARY: undefined } as never);
    for (const path of ['/mcp', '/files/AAAAAAAAAAAAAAAAAAAAAA/a.png', '/api/admin/me', '/developer']) {
      const res = await get(path, env);
      expect(res.status, path).toBe(503);
      expect(await res.text()).toBe('The hosted server is not set up here yet.');
    }
    expect(await (await get('/', env)).text()).toBe('site');
  });

  it('wrangler sends exactly the server paths to the Worker', async () => {
    const raw = await readFile(new URL('../../wrangler.jsonc', import.meta.url), 'utf8');
    const config = JSON.parse(raw.replace(/^\s*\/\/.*$/gm, ''));
    expect(config.assets.run_worker_first).toEqual(SERVER_PATHS);
    expect(config.env.staging.assets.run_worker_first).toEqual(SERVER_PATHS);
    // Environments inherit routes unless they set their own: staging must never take the live address.
    expect(config.routes).toEqual([{ pattern: 'glass-studio.webspenser.com', custom_domain: true }]);
    expect(config.workers_dev).toBe(true);
    expect(config.env.staging.routes).toEqual([]);
    expect(config.env.staging.workers_dev).toBe(true);
  });
});

describe('isServerPath', () => {
  it('is true for the server paths', () => {
    for (const p of ['/mcp', '/files/a/b.png', '/api/admin/me', '/developer', '/developer.html']) expect(isServerPath(p), p).toBe(true);
  });

  it('is false for site paths and near misses', () => {
    for (const p of ['/', '/render', '/assets/main.js', '/mcpx', '/developers']) expect(isServerPath(p), p).toBe(false);
  });
});
