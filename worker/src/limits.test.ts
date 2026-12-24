import { describe, expect, it } from 'vitest';
import { DAILY_DESIGNS, spend } from './limits.ts';
import { fakeKv } from './testing.ts';

const NOW = new Date('2026-12-24T23:30:00Z');
const REFUSED = 'This token has reached its limit of 200 designs for today. The limit resets at 00:00 UTC.';

describe('the daily limit', () => {
  it('200 designs pass and the 201st is refused', async () => {
    const kv = fakeKv();
    expect(DAILY_DESIGNS).toBe(200);
    for (let i = 0; i < 66; i++) expect(await spend(kv, 'a', 3, NOW)).toEqual({ ok: true });
    expect(await spend(kv, 'a', 2, NOW)).toEqual({ ok: true });
    expect(await spend(kv, 'a', 1, NOW)).toEqual({ ok: false, message: REFUSED });
  });

  it('a call that would pass the limit spends nothing', async () => {
    const kv = fakeKv();
    for (let i = 0; i < 66; i++) await spend(kv, 'a', 3, NOW);
    expect((await spend(kv, 'a', 3, NOW)).ok).toBe(false);
    expect(await spend(kv, 'a', 2, NOW)).toEqual({ ok: true });
  });

  it('the count starts again on the next UTC day', async () => {
    const kv = fakeKv();
    for (let i = 0; i < 100; i++) await spend(kv, 'a', 2, NOW);
    expect((await spend(kv, 'a', 1, NOW)).ok).toBe(false);
    expect(await spend(kv, 'a', 1, new Date('2026-12-25T00:00:01Z'))).toEqual({ ok: true });
  });

  it('tokens count separately', async () => {
    const kv = fakeKv();
    for (let i = 0; i < 100; i++) await spend(kv, 'a', 2, NOW);
    expect(await spend(kv, 'b', 3, NOW)).toEqual({ ok: true });
  });

  it('a damaged count or a senseless amount is refused, not treated as zero', async () => {
    const kv = fakeKv();
    await kv.put('count:a:2026-12-24', 'not a number');
    expect((await spend(kv, 'a', 1, NOW)).ok).toBe(false);
    for (const n of [0, -1, 1.5, Number.NaN]) expect((await spend(fakeKv(), 'b', n, NOW)).ok, String(n)).toBe(false);
  });

  it('the count is kept for two days', async () => {
    const kv = fakeKv();
    let ttl: number | undefined;
    await spend({ ...kv, put: async (k, v, o) => ((ttl = o?.expirationTtl), kv.put(k, v, o)) }, 'a', 1, NOW);
    expect(ttl).toBe(172800);
  });
});
