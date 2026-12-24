import type { Bucket, Env, Kv } from './env.ts';

/** In-memory stand-ins for the Worker's bindings. Tests only. */

export function fakeKv(): Kv {
  const data = new Map<string, string>();
  return {
    get: async (key) => data.get(key) ?? null,
    put: async (key, value) => {
      data.set(key, value);
    },
    delete: async (key) => {
      data.delete(key);
    },
    list: async ({ prefix }) => ({ keys: [...data.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })) }),
  };
}

export function fakeBucket(): Bucket & { keys(): string[] } {
  const data = new Map<string, { bytes: Uint8Array; contentType: string }>();
  return {
    put: async (key, body, opts) => {
      data.set(key, { bytes: body, contentType: opts.httpMetadata.contentType });
    },
    get: async (key) => {
      const hit = data.get(key);
      if (!hit) return null;
      return { body: new Blob([hit.bytes]).stream(), httpMetadata: { contentType: hit.contentType } };
    },
    keys: () => [...data.keys()],
  };
}

export function fakeEnv(over: Partial<Env> = {}): Env {
  return { ASSETS: { fetch: async () => new Response('site') }, KV: fakeKv(), FILES: fakeBucket(), BROWSER: {}, ...over };
}
