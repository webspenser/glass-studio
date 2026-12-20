import { describe, expect, it } from 'vitest';
import { PREVIOUS_KEY, stashPrevious, takePrevious } from './linkOpen';
import { starterPresets } from './presets';
import { StudioState, normalizeState } from './state';

const withoutIds = (s: StudioState): unknown => ({ ...s, shapes: s.shapes.map(({ id: _id, ...rest }) => rest) });

function fakeStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
  };
}

describe('the previous design kept when a link opens', () => {
  it('comes back once, exactly', () => {
    const storage = fakeStorage();
    const design = starterPresets()[2];
    stashPrevious(design, storage);
    expect(withoutIds(takePrevious(storage)!)).toEqual(withoutIds(normalizeState(design)));
    expect(takePrevious(storage)).toBeNull();
  });

  it('is cleared when there was no design to keep', () => {
    const storage = fakeStorage({ [PREVIOUS_KEY]: JSON.stringify(starterPresets()[0]) });
    stashPrevious(null, storage);
    expect(storage.map.has(PREVIOUS_KEY)).toBe(false);
  });

  it('is dropped when it cannot be read', () => {
    const storage = fakeStorage({ [PREVIOUS_KEY]: '{bad' });
    expect(takePrevious(storage)).toBeNull();
    expect(storage.map.has(PREVIOUS_KEY)).toBe(false);
  });

  it('does not break the page when storage is full', () => {
    const storage = { setItem: () => { throw new Error('full'); }, removeItem: () => {} };
    expect(() => stashPrevious(starterPresets()[0], storage)).not.toThrow();
  });
});
