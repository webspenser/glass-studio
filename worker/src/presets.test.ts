import { describe, expect, it } from 'vitest';
import { SHAPE_LIMIT, defaultState, makeShape } from '../../src/state';
import { MAX_PRESETS, deletePreset, getPreset, loadPresets, savePreset, slugName } from './presets.ts';
import { fakeKv } from './testing.ts';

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
    const kv = fakeKv();
    await savePreset(kv, design('Blog Cover'), false);
    const all = await loadPresets(kv);
    expect(Object.keys(all)).toEqual(['Blog Cover']);
    expect((all['Blog Cover'] as { name: string }).name).toBe('Blog Cover');
    expect(((await getPreset(kv, 'Blog Cover')) as { name: string }).name).toBe('Blog Cover');
    expect(await getPreset(kv, 'Nothing here')).toBeNull();
    expect(await getPreset(kv, '///')).toBeNull();
  });

  it('names that slug the same collide', async () => {
    const kv = fakeKv();
    await savePreset(kv, design('Hero / v2', { glass: { ...defaultState().glass, slatWidth: 11 } }), false);
    await expect(savePreset(kv, design('hero-v2'), false)).rejects.toThrow('A preset named "Hero / v2" already exists. Pass overwrite to replace it.');
    expect(Object.keys(await loadPresets(kv))).toEqual(['Hero / v2']);
    await savePreset(kv, design('hero-v2', { glass: { ...defaultState().glass, slatWidth: 22 } }), true);
    const all = await loadPresets(kv);
    expect(Object.keys(all)).toEqual(['hero-v2']);
    expect((all['hero-v2'] as { glass: { slatWidth: number } }).glass.slatWidth).toBe(22);
  });

  it('what is stored is the normalized design', async () => {
    const kv = fakeKv();
    const shapes = Array.from({ length: 40 }, () => makeShape());
    await savePreset(kv, { ...design('Big'), shapes, somethingElse: '<script>' } as never, false);
    const stored = (await getPreset(kv, 'Big')) as { shapes: unknown[]; somethingElse?: unknown };
    expect(stored.somethingElse).toBeUndefined();
    expect(stored.shapes).toHaveLength(SHAPE_LIMIT);
    expect(SHAPE_LIMIT).toBe(16);
  });

  it('a broken entry is skipped, not fatal', async () => {
    const kv = fakeKv();
    await savePreset(kv, design('Good'), false);
    await kv.put('preset:broken', '{not json');
    await kv.put('preset:empty', 'null');
    expect(Object.keys(await loadPresets(kv))).toEqual(['Good']);
    expect(await getPreset(kv, 'broken')).toBeNull();
  });

  it('the 201st preset is refused', async () => {
    const kv = fakeKv();
    expect(MAX_PRESETS).toBe(200);
    for (let i = 0; i < 200; i++) await kv.put(`preset:p${i}`, JSON.stringify(design(`p${i}`)));
    await expect(savePreset(kv, design('One more'), false)).rejects.toThrow('The cloud library is full (200 presets). Delete one first.');
    // Replacing one that is already there is still allowed.
    await savePreset(kv, design('p7'), true);
  });

  it('an oversized design is refused', async () => {
    const kv = fakeKv();
    await expect(savePreset(kv, design('x'.repeat(250_000)), false)).rejects.toThrow('This design is too large to save.');
    expect(await loadPresets(kv)).toEqual({});
  });

  it('a design without a usable name is refused', async () => {
    await expect(savePreset(fakeKv(), design('///'), false)).rejects.toThrow('Give the preset a name with at least one letter or number.');
  });

  it('deleting removes it, and says whether there was anything to remove', async () => {
    const kv = fakeKv();
    await savePreset(kv, design('Gone'), false);
    expect(await deletePreset(kv, 'Gone')).toBe(true);
    expect(await deletePreset(kv, 'Gone')).toBe(false);
    expect(await deletePreset(kv, '///')).toBe(false);
    expect(await loadPresets(kv)).toEqual({});
  });
});
