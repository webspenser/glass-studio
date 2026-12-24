import type { Bucket, Env, Kv } from './env.ts';
import { DesignCounter } from './limits.ts';
import type { CounterNamespace } from './limits.ts';
import { PresetLibrary } from './presets.ts';
import type { LibraryNamespace } from './presets.ts';
import type { Rendered, RenderSession, Renderer } from './renderer.ts';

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
      return { body: new Blob([hit.bytes as BlobPart]).stream(), httpMetadata: { contentType: hit.contentType } };
    },
    keys: () => [...data.keys()],
  };
}

/** Real counters over in-memory storage, one per name, as the Durable Object binding would give. */
export function fakeCounters(): CounterNamespace & { storageOf(name: string): Map<string, unknown> } {
  const made = new Map<string, { counter: DesignCounter; data: Map<string, unknown> }>();
  const entry = (name: string) => {
    let hit = made.get(name);
    if (!hit) {
      const data = new Map<string, unknown>();
      // Storage answers on a later tick, as the real one does, so calls in flight can overlap.
      const storage = {
        get: async (key: string) => (await Promise.resolve(), data.get(key)),
        put: async (key: string, value: unknown) => {
          await Promise.resolve();
          data.set(key, value);
        },
      };
      hit = { counter: new DesignCounter({ storage }), data };
      made.set(name, hit);
    }
    return hit;
  };
  return {
    idFromName: (name) => name,
    get: (id) => ({ fetch: (url, init) => entry(id as string).counter.fetch(new Request(url, init)) }),
    // Drops the live counter so the next call reads the storage afresh, like a restarted object.
    storageOf: (name) => {
      const { data } = entry(name);
      made.delete(name);
      const fresh = entry(name);
      for (const [k, v] of data) fresh.data.set(k, v);
      return fresh.data;
    },
  };
}

/**
 * The real library over in-memory storage, as the Durable Object binding
 * would give. `data` is the storage itself; `restart` drops the live object
 * so the next call reads the storage afresh; `failWrites` makes writes throw.
 */
export function fakeLibrary(): LibraryNamespace & { data: Map<string, unknown>; restart(): void; failWrites(on: boolean): void } {
  const data = new Map<string, unknown>();
  let failing = false;
  // Storage answers on a later tick, as the real one does, so calls in flight can overlap.
  const storage = {
    get: async (key: string) => (await Promise.resolve(), data.get(key)),
    put: async (key: string, value: unknown) => {
      await Promise.resolve();
      if (failing) throw new Error('storage write failed');
      data.set(key, value);
    },
    delete: async (key: string) => {
      await Promise.resolve();
      if (failing) throw new Error('storage write failed');
      return data.delete(key);
    },
    list: async () => (await Promise.resolve(), new Map(data)),
  };
  let live: PresetLibrary | null = null;
  return {
    data,
    restart: () => {
      live = null;
    },
    failWrites: (on) => {
      failing = on;
    },
    idFromName: (name) => name,
    get: () => ({
      fetch: async (url, init) => {
        live ??= new PresetLibrary({ storage });
        try {
          return await live.fetch(new Request(url, init));
        } catch {
          // The platform turns an object's uncaught error into a failed call.
          return new Response('error', { status: 500 });
        }
      },
    }),
  };
}

export function fakeEnv(over: Partial<Env> = {}): Env {
  return { ASSETS: { fetch: async () => new Response('site') }, KV: fakeKv(), FILES: fakeBucket(), BROWSER: {}, COUNTER: fakeCounters(), LIBRARY: fakeLibrary(), ...over };
}

/** A valid Rendered for a request, as the render page would give it. */
export function fakeRendered(req: unknown, siteUrl = 'https://example.test/'): Rendered {
  const name = (req as { name?: string } | null)?.name ?? 'design';
  return { name: `${name}.png`, mime: 'image/png', w: 1200, h: 630, base64: btoa(`full ${name}`), previewBase64: btoa('preview'), link: `${siteUrl}#d=1.${name}`, notes: [] };
}

/**
 * A renderer that opens no browser. `script` decides what the n-th render
 * (counting from 1) gives; returning an Error makes that render throw it.
 */
export function fakeRenderer(script?: (req: unknown, n: number) => Rendered | Error): Renderer & { opened: number; closed: number } {
  const renderer = {
    opened: 0,
    closed: 0,
    async open(): Promise<RenderSession> {
      renderer.opened++;
      let n = 0;
      return {
        async render(req, _saved, opts) {
          n++;
          const result = script ? script(req, n) : fakeRendered(req, opts.siteUrl);
          if (result instanceof Error) throw result;
          return opts.preview === 'none' ? { ...result, previewBase64: null } : result;
        },
        async close() {
          renderer.closed++;
        },
      };
    },
  };
  return renderer;
}
