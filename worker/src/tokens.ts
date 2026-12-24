import type { Kv } from './env.ts';

/**
 * Access tokens for the MCP endpoint. A token is shown once, when it is
 * made; only its SHA-256 is stored, so nothing here can give a token back.
 * Lookup is by that hash, so checking a token is one read.
 */

export interface TokenRecord {
  /** The first 12 hex characters of the token's hash. Safe to show. */
  id: string;
  name: string;
  created: string;
  lastUsed: string | null;
}

export const MAX_TOKENS = 20;
const PREFIX = 'token:';
const TOKEN_SHAPE = /^gs_[A-Za-z0-9_-]{43}$/;
const ID_SHAPE = /^[0-9a-f]{12}$/;
const HOUR_MS = 3_600_000;

async function sha256Hex(text: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
  return [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function base64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function parseRecord(raw: string | null): TokenRecord | null {
  if (!raw) return null;
  try {
    const r = JSON.parse(raw) as Partial<TokenRecord>;
    if (typeof r.id !== 'string' || typeof r.name !== 'string' || typeof r.created !== 'string') return null;
    return { id: r.id, name: r.name, created: r.created, lastUsed: typeof r.lastUsed === 'string' ? r.lastUsed : null };
  } catch {
    return null;
  }
}

export async function listTokens(kv: Kv): Promise<TokenRecord[]> {
  const { keys } = await kv.list({ prefix: PREFIX });
  const records = await Promise.all(keys.map(async (k) => parseRecord(await kv.get(k.name))));
  return records.filter((r): r is TokenRecord => r !== null).sort((a, b) => b.created.localeCompare(a.created));
}

export async function createToken(kv: Kv, name: string, now: Date): Promise<{ token: string; record: TokenRecord }> {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (trimmed.length < 1 || trimmed.length > 60) throw new Error('Give the token a name of 1 to 60 characters.');
  const { keys } = await kv.list({ prefix: PREFIX });
  if (keys.length >= MAX_TOKENS) throw new Error(`There are already ${MAX_TOKENS} tokens. Revoke one first.`);
  const token = `gs_${base64Url(crypto.getRandomValues(new Uint8Array(32)))}`;
  const hash = await sha256Hex(token);
  const record: TokenRecord = { id: hash.slice(0, 12), name: trimmed, created: now.toISOString(), lastUsed: null };
  await kv.put(PREFIX + hash, JSON.stringify(record));
  return { token, record };
}

/** The token of an "Authorization: Bearer <token>" header. Nothing else is read. */
export function bearerOf(request: Request): string | null {
  const match = /^bearer +(\S+)$/i.exec(request.headers.get('Authorization') ?? '');
  return match ? match[1] : null;
}

export async function checkToken(kv: Kv, bearer: string | null, now: Date): Promise<TokenRecord | null> {
  if (!bearer || !TOKEN_SHAPE.test(bearer)) return null;
  const key = PREFIX + (await sha256Hex(bearer));
  const record = parseRecord(await kv.get(key));
  if (!record) return null;
  // Written at most once an hour, so a busy token does not write on every call.
  if (!record.lastUsed || now.getTime() - Date.parse(record.lastUsed) > HOUR_MS) {
    record.lastUsed = now.toISOString();
    await kv.put(key, JSON.stringify(record));
  }
  return record;
}

export async function revokeToken(kv: Kv, id: string): Promise<boolean> {
  if (typeof id !== 'string' || !ID_SHAPE.test(id)) return false;
  const { keys } = await kv.list({ prefix: PREFIX + id });
  await Promise.all(keys.map((k) => kv.delete(k.name)));
  return keys.length > 0;
}
