import type { Bucket, Env, Kv } from './env.ts';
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

export function fakeEnv(over: Partial<Env> = {}): Env {
  return { ASSETS: { fetch: async () => new Response('site') }, KV: fakeKv(), FILES: fakeBucket(), BROWSER: {}, ...over };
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
