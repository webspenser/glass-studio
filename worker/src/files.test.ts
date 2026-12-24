import { describe, expect, it } from 'vitest';
import { serveFile, storeFile } from './files.ts';
import worker from './index.ts';
import { fakeBucket, fakeEnv } from './testing.ts';

const BYTES = new Uint8Array([137, 80, 78, 71, 0, 255, 1, 2]);
const ctx = {} as ExecutionContext;

describe('rendered files', () => {
  it('a stored file comes back byte for byte with its stored type', async () => {
    const bucket = fakeBucket();
    const stored = await storeFile(bucket, 'Deep Cove hero.png', BYTES, 'image/png');
    expect(stored.bytes).toBe(BYTES.length);
    expect(stored.path).toMatch(/^\/files\/[A-Za-z0-9_-]+\/DeepCovehero\.png$/);
    const res = await serveFile(bucket, stored.path);
    expect(res.status).toBe(200);
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(BYTES);
    expect(res.headers.get('Content-Type')).toBe('image/png');
    expect(res.headers.get('Cache-Control')).toBe('public, max-age=31536000, immutable');
    expect(res.headers.get('X-Content-Type-Options')).toBe('nosniff');
  });

  it('two files with the same name get different paths', async () => {
    const bucket = fakeBucket();
    const a = await storeFile(bucket, 'a.png', BYTES, 'image/png');
    const b = await storeFile(bucket, 'a.png', BYTES, 'image/png');
    expect(a.path).not.toBe(b.path);
  });

  it('the id carries at least 128 bits', async () => {
    const { path } = await storeFile(fakeBucket(), 'a.png', BYTES, 'image/png');
    expect(path.split('/')[2]).toMatch(/^[A-Za-z0-9_-]{22}$/);
  });

  it('paths that do not name a stored file are 404', async () => {
    const bucket = fakeBucket();
    const { path } = await storeFile(bucket, 'a.png', BYTES, 'image/png');
    const id = path.split('/')[2];
    const other = `${id[0] === 'A' ? 'B' : 'A'}${id.slice(1)}`;
    for (const p of [`/files/${other}/a.png`, `/files/${id}/b.png`, `/files/${id}/../x`, `/files/${id}/a%2Fb.png`, `/files/${id}`, '/files/']) {
      expect((await serveFile(bucket, p)).status, p).toBe(404);
    }
  });

  it('the content type is the stored one', async () => {
    const bucket = fakeBucket();
    const { path } = await storeFile(bucket, 'picture.jpg', BYTES, 'image/png');
    expect((await serveFile(bucket, path)).headers.get('Content-Type')).toBe('image/png');
  });

  it('a name with no allowed extension is refused', async () => {
    for (const name of ['x.svg', 'x', 'x.png.html']) {
      await expect(storeFile(fakeBucket(), name, BYTES, 'image/png')).rejects.toThrow(`Glass Studio could not name the file "${name}".`);
    }
  });

  it('a name that is only an extension is refused', async () => {
    await expect(storeFile(fakeBucket(), '日本.png', BYTES, 'image/png')).rejects.toThrow('Glass Studio could not name the file');
  });
});

describe('the /files route', () => {
  it('serves a stored file on GET and refuses other methods', async () => {
    const env = fakeEnv();
    const { path } = await storeFile(env.FILES, 'a.png', BYTES, 'image/png');
    const got = await worker.fetch(new Request(`https://glass.test${path}`), env, ctx);
    expect(got.status).toBe(200);
    const posted = await worker.fetch(new Request(`https://glass.test${path}`, { method: 'POST' }), env, ctx);
    expect(posted.status).toBe(405);
  });
});
