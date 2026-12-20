import { StudioState, normalizeState } from './state';

/**
 * A design carried in a link: the whole design as JSON, deflated and written
 * in URL-safe base64, in the address's hash so it never reaches a server.
 *
 *   https://site/#d=1.<payload>
 *
 * The "1." is the format version. What a link holds is untrusted: it is only
 * ever used after normalizeState.
 */

const VERSION = '1';
const DAMAGED = 'This link is damaged and cannot be read.';

export class LinkError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LinkError';
  }
}

export function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(text)) throw new LinkError(DAMAGED);
  const binary = atob(text.replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** A real design is a few kilobytes. Anything far beyond these is not one. */
const MAX_PAYLOAD_CHARS = 200_000;
const MAX_JSON_BYTES = 2_000_000;

/**
 * Run bytes through a (de)compression stream. Stops as soon as the output
 * passes `limit`, so a small link cannot unpack into a huge amount of memory.
 */
async function pipe(bytes: Uint8Array, through: CompressionStream | DecompressionStream, limit = Infinity): Promise<Uint8Array> {
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(through as unknown as ReadableWritablePair<Uint8Array, Uint8Array>);
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > limit) {
      await reader.cancel();
      throw new LinkError(DAMAGED);
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

/** The part of a link after "#d=". */
export async function encodeDesign(state: StudioState): Promise<string> {
  const json = new TextEncoder().encode(JSON.stringify(state));
  return `${VERSION}.${toBase64Url(await pipe(json, new CompressionStream('deflate-raw')))}`;
}

/** A link that opens this design on the site at `siteUrl`. */
export async function designLink(state: StudioState, siteUrl: string): Promise<string> {
  return `${siteUrl.split('#')[0]}#d=${await encodeDesign(state)}`;
}

export function hasDesignLink(hash: string): boolean {
  return hash.startsWith('#d=');
}

/** Read a design from a full link, a bare "#d=…" hash, or a bare payload. */
export async function readDesignLink(input: string): Promise<StudioState> {
  const text = input.trim();
  let payload: string;
  const at = text.indexOf('#d=');
  if (at >= 0) payload = text.slice(at + 3);
  else if (/^\d+\./.test(text)) payload = text;
  else throw new LinkError('This is not a Glass Studio link.');

  const dot = payload.indexOf('.');
  const version = dot < 0 ? '' : payload.slice(0, dot);
  if (!/^\d+$/.test(version)) throw new LinkError(DAMAGED);
  if (version !== VERSION) throw new LinkError('This link was made by a newer Glass Studio.');

  if (payload.length > MAX_PAYLOAD_CHARS) throw new LinkError(DAMAGED);

  let parsed: unknown;
  try {
    const json = await pipe(fromBase64Url(payload.slice(dot + 1)), new DecompressionStream('deflate-raw'), MAX_JSON_BYTES);
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json));
  } catch {
    throw new LinkError(DAMAGED);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new LinkError(DAMAGED);
  return normalizeState(parsed);
}
