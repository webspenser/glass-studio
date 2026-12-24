import type { Bucket } from './env.ts';

/**
 * Rendered files live in R2 and are fetched by link. A link is not guarded
 * by a token, so its id must be unguessable: 16 random bytes. The bucket's
 * lifecycle rule removes files after 30 days.
 */

const ID = '[A-Za-z0-9_-]{22}';
const NAME = '[A-Za-z0-9_-][A-Za-z0-9._-]*\\.(?:png|jpg|webp)';
const SAFE_NAME = new RegExp(`^${NAME}$`);
const FILE_PATH = new RegExp(`^/files/(${ID})/(${NAME})$`);

function randomId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function storeFile(bucket: Bucket, name: string, bytes: Uint8Array, mime: string): Promise<{ path: string; bytes: number }> {
  const safeName = name.replace(/[^A-Za-z0-9._-]/g, '');
  if (!SAFE_NAME.test(safeName)) throw new Error(`Glass Studio could not name the file "${name}".`);
  const key = `${randomId()}/${safeName}`;
  await bucket.put(key, bytes, { httpMetadata: { contentType: mime } });
  return { path: `/files/${key}`, bytes: bytes.length };
}

const notFound = () => new Response('Not found', { status: 404 });

export async function serveFile(bucket: Bucket, pathname: string): Promise<Response> {
  const match = FILE_PATH.exec(pathname);
  if (!match) return notFound();
  const object = await bucket.get(`${match[1]}/${match[2]}`);
  if (!object) return notFound();
  return new Response(object.body, {
    headers: {
      'Content-Type': object.httpMetadata?.contentType ?? 'application/octet-stream',
      'Cache-Control': 'public, max-age=31536000, immutable',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
