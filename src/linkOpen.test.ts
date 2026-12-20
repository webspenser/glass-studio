import { describe, expect, it } from 'vitest';
import { PREVIOUS_KEY, hasPrevious, markLinked, stashPrevious, swapPrevious, takePrevious } from './linkOpen';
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
    const storage = { getItem: () => null, setItem: () => { throw new Error("full"); }, removeItem: () => {} };
    expect(() => stashPrevious(starterPresets()[0], storage)).not.toThrow();
  });

  it('is not displaced by a design that itself came from a link and was not edited', () => {
    const storage = fakeStorage();
    const mine = starterPresets()[2];
    // The site records the linked design as it is shown, which is after loading it.
    const linkA = normalizeState(starterPresets()[3]);
    // A link opens over my work.
    stashPrevious(mine, storage);
    markLinked(linkA, storage);
    // A second link opens while link A is still on screen, untouched.
    stashPrevious(normalizeState(JSON.parse(JSON.stringify(linkA))), storage);
    expect(hasPrevious(storage)).toBe(true);
    expect(withoutIds(takePrevious(storage)!)).toEqual(withoutIds(normalizeState(mine)));
  });

  it('is replaced by a linked design once that design has been edited', () => {
    const storage = fakeStorage();
    const linkA = normalizeState(starterPresets()[3]);
    stashPrevious(starterPresets()[2], storage);
    markLinked(linkA, storage);
    const edited = normalizeState(JSON.parse(JSON.stringify(linkA)));
    edited.glass.slatWidth += 1;
    stashPrevious(edited, storage);
    expect(takePrevious(storage)!.glass.slatWidth).toBe(edited.glass.slatWidth);
  });

  it('keeps my work when a link opens with no session and the slot is in use by an untouched link', () => {
    const storage = fakeStorage();
    expect(hasPrevious(storage)).toBe(false);
    stashPrevious(starterPresets()[1], storage);
    expect(hasPrevious(storage)).toBe(true);
  });

  it('swaps with the design on screen, so going back never throws work away', () => {
    const storage = fakeStorage();
    const mine = normalizeState(starterPresets()[2]);
    const linkedAndEdited = normalizeState(starterPresets()[3]);
    linkedAndEdited.glass.slatWidth += 5;
    stashPrevious(mine, storage);
    markLinked(normalizeState(starterPresets()[3]), storage);
    // Going back shows my design and keeps the edited linked one in its place.
    expect(withoutIds(swapPrevious(linkedAndEdited, storage)!)).toEqual(withoutIds(mine));
    // Going back again returns to the linked design, edits included.
    expect(withoutIds(swapPrevious(mine, storage)!)).toEqual(withoutIds(linkedAndEdited));
    // An untouched linked design is kept too: the swap always keeps what is on screen.
    const untouched = normalizeState(starterPresets()[3]);
    swapPrevious(untouched, storage);
    expect(withoutIds(takePrevious(storage)!)).toEqual(withoutIds(untouched));
  });

  it('leaves the screen alone when there is nothing to go back to', () => {
    const storage = fakeStorage();
    expect(swapPrevious(normalizeState(starterPresets()[0]), storage)).toBeNull();
    expect(hasPrevious(storage)).toBe(false);
  });
});
