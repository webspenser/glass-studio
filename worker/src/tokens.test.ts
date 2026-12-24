import { describe, expect, it } from 'vitest';
import type { Kv } from './env.ts';
import { fakeKv } from './testing.ts';
import { bearerOf, checkToken, createToken, listTokens, revokeToken } from './tokens.ts';

const NOW = new Date('2026-12-24T12:00:00Z');
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

/** A store that records every write and can show everything it holds. */
function spyKv(): Kv & { puts: string[]; dump(): Promise<string> } {
  const kv = fakeKv();
  const puts: string[] = [];
  return {
    ...kv,
    puts,
    put: async (key, value, opts) => {
      puts.push(key);
      await kv.put(key, value, opts);
    },
    dump: async () => {
      const { keys } = await kv.list({ prefix: '' });
      const values = await Promise.all(keys.map((k) => kv.get(k.name)));
      return JSON.stringify({ keys, values });
    },
  };
}

const withHeader = (value?: string, url = 'https://glass.test/mcp') => new Request(url, value === undefined ? {} : { headers: { Authorization: value } });

describe('tokens', () => {
  it('a new token starts with gs_ and carries 32 random bytes', async () => {
    const { token, record } = await createToken(fakeKv(), 'MediaPlex', NOW);
    expect(token).toMatch(/^gs_[A-Za-z0-9_-]{43}$/);
    expect(record).toEqual({ id: expect.stringMatching(/^[0-9a-f]{12}$/), name: 'MediaPlex', created: NOW.toISOString(), lastUsed: null });
    expect((await createToken(fakeKv(), 'Other', NOW)).token).not.toBe(token);
  });

  it('the store never holds the token', async () => {
    const kv = spyKv();
    const { token } = await createToken(kv, 'MediaPlex', NOW);
    await checkToken(kv, token, NOW);
    const held = await kv.dump();
    expect(held).toContain('MediaPlex');
    expect(held).not.toContain(token);
    expect(held).not.toContain(token.slice(3));
  });

  it('a made token checks out; anything else does not', async () => {
    const kv = fakeKv();
    const { token, record } = await createToken(kv, 'MediaPlex', NOW);
    expect((await checkToken(kv, token, NOW))?.id).toBe(record.id);
    for (const wrong of [`${token}x`, token.slice(0, -1), 'gs_', '', null, token.slice(3)]) expect(await checkToken(kv, wrong, NOW), String(wrong)).toBeNull();
  });

  it('only a Bearer header is read', () => {
    expect(bearerOf(withHeader('Bearer x'))).toBe('x');
    expect(bearerOf(withHeader('bearer x'))).toBe('x');
    expect(bearerOf(withHeader('Bearer   x'))).toBe('x');
    for (const header of ['x', 'Basic x', 'Bearer', 'Bearer x y', '']) expect(bearerOf(withHeader(header)), header).toBeNull();
    expect(bearerOf(withHeader(undefined, 'https://glass.test/mcp?token=x'))).toBeNull();
    expect(bearerOf(withHeader(undefined))).toBeNull();
  });

  it('a revoked token stops checking out', async () => {
    const kv = fakeKv();
    const { token, record } = await createToken(kv, 'MediaPlex', NOW);
    expect(await revokeToken(kv, record.id)).toBe(true);
    expect(await checkToken(kv, token, NOW)).toBeNull();
    expect(await listTokens(kv)).toEqual([]);
  });

  it('revoking an unknown id returns false and removes nothing', async () => {
    const kv = fakeKv();
    await createToken(kv, 'MediaPlex', NOW);
    for (const id of ['000000000000', '', 'x', '../token']) expect(await revokeToken(kv, id), id).toBe(false);
    expect(await listTokens(kv)).toHaveLength(1);
  });

  it('last used is written at most once an hour', async () => {
    const kv = spyKv();
    const { token } = await createToken(kv, 'MediaPlex', NOW);
    kv.puts.length = 0;
    expect((await checkToken(kv, token, later(1)))?.lastUsed).toBe(later(1).toISOString());
    await checkToken(kv, token, later(11));
    expect(kv.puts).toHaveLength(1);
    await checkToken(kv, token, later(62));
    expect(kv.puts).toHaveLength(2);
    expect((await listTokens(kv))[0].lastUsed).toBe(later(62).toISOString());
  });

  it('checking a token never writes the record that authorizes it', async () => {
    // A check that overlaps a revoke must not be able to write the token back.
    const kv = spyKv();
    const { token, record } = await createToken(kv, 'MediaPlex', NOW);
    kv.puts.length = 0;
    await checkToken(kv, token, later(1));
    await checkToken(kv, token, later(120));
    expect(kv.puts.length).toBeGreaterThan(0);
    expect(kv.puts.filter((key) => key.startsWith('token:'))).toEqual([]);
    await revokeToken(kv, record.id);
    expect(await kv.dump()).not.toContain(record.id);
  });

  it('a last-used note left behind for a revoked token does not list or authorize it', async () => {
    const kv = fakeKv();
    const { token, record } = await createToken(kv, 'MediaPlex', NOW);
    await revokeToken(kv, record.id);
    await kv.put(`used:${record.id}`, later(5).toISOString());
    expect(await checkToken(kv, token, later(6))).toBeNull();
    expect(await listTokens(kv)).toEqual([]);
  });

  it('a token still works when its last-used note cannot be written', async () => {
    const kv = fakeKv();
    const { token, record } = await createToken(kv, 'MediaPlex', NOW);
    const broken: Kv = {
      ...kv,
      put: async () => {
        throw new Error('KV PUT failed: 429 Too Many Requests');
      },
    };
    expect((await checkToken(broken, token, later(1)))?.id).toBe(record.id);
  });

  it('tokens are listed newest first', async () => {
    const kv = fakeKv();
    await createToken(kv, 'First', NOW);
    await createToken(kv, 'Second', later(5));
    expect((await listTokens(kv)).map((t) => t.name)).toEqual(['Second', 'First']);
  });

  it('names are trimmed and bounded', async () => {
    const kv = fakeKv();
    expect((await createToken(kv, '  MediaPlex  ', NOW)).record.name).toBe('MediaPlex');
    expect((await createToken(kv, 'x'.repeat(60), NOW)).record.name).toHaveLength(60);
    for (const bad of ['', '   ', 'x'.repeat(61)]) await expect(createToken(kv, bad, NOW)).rejects.toThrow('Give the token a name of 1 to 60 characters.');
    await expect(createToken(kv, 42 as unknown as string, NOW)).rejects.toThrow('Give the token a name of 1 to 60 characters.');
  });

  it('the 21st token is refused', async () => {
    const kv = fakeKv();
    for (let i = 0; i < 20; i++) await createToken(kv, `Token ${i}`, later(i));
    await expect(createToken(kv, 'One more', NOW)).rejects.toThrow('There are already 20 tokens. Revoke one first.');
    expect(await listTokens(kv)).toHaveLength(20);
  });
});
