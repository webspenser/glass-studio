import { describe, expect, it } from 'vitest';
import { DAILY_DESIGNS, spend } from './limits.ts';
import { fakeCounters } from './testing.ts';

const NOW = new Date('2026-12-24T23:30:00Z');
const REFUSED = 'This token has reached its limit of 200 designs for today. The limit resets at 00:00 UTC.';

describe('the daily limit', () => {
  it('200 designs pass and the 201st is refused', async () => {
    const counters = fakeCounters();
    expect(DAILY_DESIGNS).toBe(200);
    for (let i = 0; i < 66; i++) expect(await spend(counters, 'a', 3, NOW)).toEqual({ ok: true });
    expect(await spend(counters, 'a', 2, NOW)).toEqual({ ok: true });
    expect(await spend(counters, 'a', 1, NOW)).toEqual({ ok: false, message: REFUSED });
  });

  it('a call that would pass the limit spends nothing', async () => {
    const counters = fakeCounters();
    for (let i = 0; i < 66; i++) await spend(counters, 'a', 3, NOW);
    expect((await spend(counters, 'a', 3, NOW)).ok).toBe(false);
    expect(await spend(counters, 'a', 2, NOW)).toEqual({ ok: true });
  });

  it('calls made at the same moment are all counted', async () => {
    // Many calls in flight together must not each see the old count.
    const counters = fakeCounters();
    const results = await Promise.all(Array.from({ length: 100 }, () => spend(counters, 'a', 3, NOW)));
    expect(results.filter((r) => r.ok)).toHaveLength(66);
    expect(await spend(counters, 'a', 2, NOW)).toEqual({ ok: true });
    expect((await spend(counters, 'a', 1, NOW)).ok).toBe(false);
  });

  it('the count starts again on the next UTC day', async () => {
    const counters = fakeCounters();
    for (let i = 0; i < 100; i++) await spend(counters, 'a', 2, NOW);
    expect((await spend(counters, 'a', 1, NOW)).ok).toBe(false);
    expect(await spend(counters, 'a', 1, new Date('2026-12-25T00:00:01Z'))).toEqual({ ok: true });
  });

  it('tokens count separately', async () => {
    const counters = fakeCounters();
    for (let i = 0; i < 100; i++) await spend(counters, 'a', 2, NOW);
    expect(await spend(counters, 'b', 3, NOW)).toEqual({ ok: true });
  });

  it('a damaged count or a senseless amount is refused, not treated as zero', async () => {
    const counters = fakeCounters();
    await spend(counters, 'a', 1, NOW);
    counters.storageOf('a').set('count', { day: '2026-12-24', used: 'not a number' });
    expect((await spend(counters, 'a', 1, NOW)).ok).toBe(false);
    for (const n of [0, -1, 1.5, Number.NaN, 201]) expect((await spend(fakeCounters(), 'b', n, NOW)).ok, String(n)).toBe(false);
  });

  it('a counter that cannot be reached refuses', async () => {
    const counters = fakeCounters();
    counters.get = () => ({
      fetch: async () => {
        throw new Error('unreachable');
      },
    });
    expect(await spend(counters, 'a', 1, NOW)).toEqual({ ok: false, message: 'The daily limit could not be checked. Try again shortly.' });
  });
});
