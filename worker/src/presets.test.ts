import { describe, expect, it } from 'vitest';
import { SHAPE_LIMIT, defaultState, makeShape } from '../../src/state';
import { MAX_PRESETS, deletePreset, getPreset, loadPresets, savePreset, slugName } from './presets.ts';
import { fakeLibrary } from './testing.ts';

const design = (name: string, over: Record<string, unknown> = {}) => ({ ...defaultState(), name, ...over });

describe('slugName', () => {
  it('makes a lower-case key from a name', () => {
    expect(slugName('Hero / v2')).toBe('hero-v2');
    expect(slugName('  Blog Cover  ')).toBe('blog-cover');
    expect(slugName('hero-v2')).toBe('hero-v2');
  });

  it('a name with nothing usable is refused', () => {
    for (const name of ['///', '', '   ', '日本']) expect(() => slugName(name), name).toThrow('Give the preset a name with at least one letter or number.');
    expect(() => slugName(5 as unknown as string)).toThrow('Give the preset a name with at least one letter or number.');
  });

  it('a very long name gives a bounded key', () => {
    expect(slugName('a'.repeat(500)).length).toBeLessThanOrEqual(80);
  });
});

describe('the cloud preset library', () => {
  it('a saved preset loads back under its name', async () => {
    const lib = fakeLibrary();
    await savePreset(lib, design('Blog Cover'), false);
    const all = await loadPresets(lib);
    expect(Object.keys(all)).toEqual(['Blog Cover']);
    expect((all['Blog Cover'] as { name: string }).name).toBe('Blog Cover');
    expect(((await getPreset(lib, 'Blog Cover')) as { name: string }).name).toBe('Blog Cover');
    expect(await getPreset(lib, 'Nothing here')).toBeNull();
    expect(await getPreset(lib, '///')).toBeNull();
  });

  it('names that slug the same collide', async () => {
    const lib = fakeLibrary();
    await savePreset(lib, design('Hero / v2', { glass: { ...defaultState().glass, slatWidth: 11 } }), false);
    await expect(savePreset(lib, design('hero-v2'), false)).rejects.toThrow('A preset named "Hero / v2" already exists. Pass overwrite to replace it.');
    expect(Object.keys(await loadPresets(lib))).toEqual(['Hero / v2']);
    await savePreset(lib, design('hero-v2', { glass: { ...defaultState().glass, slatWidth: 22 } }), true);
    const all = await loadPresets(lib);
    expect(Object.keys(all)).toEqual(['hero-v2']);
    expect((all['hero-v2'] as { glass: { slatWidth: number } }).glass.slatWidth).toBe(22);
  });

  it('what is stored is the normalized design', async () => {
    const lib = fakeLibrary();
    const shapes = Array.from({ length: 40 }, () => makeShape());
    await savePreset(lib, { ...design('Big'), shapes, somethingElse: '<script>' } as never, false);
    const stored = (await getPreset(lib, 'Big')) as { shapes: unknown[]; somethingElse?: unknown };
    expect(stored.somethingElse).toBeUndefined();
    expect(stored.shapes).toHaveLength(SHAPE_LIMIT);
    expect(SHAPE_LIMIT).toBe(16);
  });

  it('a broken entry is skipped, not fatal', async () => {
    const lib = fakeLibrary();
    await savePreset(lib, design('Good'), false);
    lib.data.set('broken', '{not json');
    lib.data.set('empty', 'null');
    lib.data.set('number', 7);
    lib.restart();
    expect(Object.keys(await loadPresets(lib))).toEqual(['Good']);
    expect(await getPreset(lib, 'broken')).toBeNull();
  });

  it('the 201st preset is refused', async () => {
    const lib = fakeLibrary();
    expect(MAX_PRESETS).toBe(200);
    for (let i = 0; i < 200; i++) lib.data.set(`p${i}`, JSON.stringify(design(`p${i}`)));
    lib.restart();
    await expect(savePreset(lib, design('One more'), false)).rejects.toThrow('The cloud library is full (200 presets). Delete one first.');
    // Replacing one that is already there is still allowed.
    await savePreset(lib, design('p7'), true);
  });

  it('an oversized design is refused', async () => {
    const lib = fakeLibrary();
    await expect(savePreset(lib, design('x'.repeat(250_000)), false)).rejects.toThrow('This design is too large to save.');
    expect(await loadPresets(lib)).toEqual({});
  });

  it('a design without a usable name is refused', async () => {
    await expect(savePreset(fakeLibrary(), design('///'), false)).rejects.toThrow('Give the preset a name with at least one letter or number.');
  });

  it('deleting removes it, and says whether there was anything to remove', async () => {
    const lib = fakeLibrary();
    await savePreset(lib, design('Gone'), false);
    expect(await deletePreset(lib, 'Gone')).toBe(true);
    expect(await deletePreset(lib, 'Gone')).toBe(false);
    expect(await deletePreset(lib, '///')).toBe(false);
    expect(await loadPresets(lib)).toEqual({});
  });

  it('two saves of one new name at the same moment: exactly one is kept', async () => {
    const lib = fakeLibrary();
    const results = await Promise.allSettled([
      savePreset(lib, design('Hero', { glass: { ...defaultState().glass, slatWidth: 11 } }), false),
      savePreset(lib, design('hero', { glass: { ...defaultState().glass, slatWidth: 22 } }), false),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(Object.keys(await loadPresets(lib))).toHaveLength(1);
  });

  it('saves racing for the last place do not overfill the library', async () => {
    const lib = fakeLibrary();
    for (let i = 0; i < 199; i++) lib.data.set(`p${i}`, JSON.stringify(design(`p${i}`)));
    lib.restart();
    const results = await Promise.allSettled([1, 2, 3].map((n) => savePreset(lib, design(`Late ${n}`), false)));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(Object.keys(await loadPresets(lib))).toHaveLength(200);
  });

  it('presets are still there after the library restarts', async () => {
    const lib = fakeLibrary();
    await savePreset(lib, design('Kept'), false);
    lib.restart();
    expect(Object.keys(await loadPresets(lib))).toEqual(['Kept']);
    await expect(savePreset(lib, design('kept'), false)).rejects.toThrow('A preset named "Kept" already exists. Pass overwrite to replace it.');
  });

  it('a save that could not be written is not remembered as saved', async () => {
    const lib = fakeLibrary();
    lib.failWrites(true);
    await expect(savePreset(lib, design('Lost'), false)).rejects.toThrow('The cloud library could not be reached. Try again shortly.');
    lib.failWrites(false);
    expect(await loadPresets(lib)).toEqual({});
    await savePreset(lib, design('Lost'), false);
    expect(Object.keys(await loadPresets(lib))).toEqual(['Lost']);
  });

  it('a library that cannot be reached says so', async () => {
    const down = { idFromName: (n: string) => n, get: () => ({ fetch: async () => Promise.reject(new Error('down')) }) };
    await expect(loadPresets(down)).rejects.toThrow('The cloud library could not be reached. Try again shortly.');
    await expect(savePreset(down, design('A'), false)).rejects.toThrow('The cloud library could not be reached. Try again shortly.');
  });
});
