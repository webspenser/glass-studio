import { describe, expect, it } from 'vitest';
import { RequestError, resolveRequest } from './request';
import { designLink } from '../link';
import { lookPreset, starterPresets } from '../presets';
import { StudioState, defaultState, normalizeState } from '../state';

const withoutIds = (s: StudioState): unknown => ({ ...s, shapes: s.shapes.map(({ id: _id, ...rest }) => rest) });
const same = (a: StudioState, b: StudioState) => expect(withoutIds(a)).toEqual(withoutIds(b));

describe('resolveRequest: where a design starts', () => {
  it('starts from the first starter preset when nothing is said', async () => {
    const { state, notes } = await resolveRequest({}, {});
    same(state, normalizeState(starterPresets()[0]));
    expect(notes).toEqual([]);
  });

  it('prefers a saved preset over a starter of the same name, and finds starters', async () => {
    const mine = { ...defaultState(), name: 'Mine' };
    same((await resolveRequest({ start: { preset: 'Mine' } }, { Mine: mine })).state, normalizeState(mine));
    const starter = starterPresets()[2];
    same((await resolveRequest({ start: { preset: starter.name } }, {})).state, normalizeState(starter));
    const shadow = { ...defaultState(), name: starter.name };
    same((await resolveRequest({ start: { preset: starter.name } }, { [starter.name]: shadow })).state, normalizeState(shadow));
  });

  it('names what exists when a preset is not found', async () => {
    const err = await resolveRequest({ start: { preset: 'Nope' } }, { Mine: defaultState() }).catch((e) => e);
    expect(err).toBeInstanceOf(RequestError);
    expect(err.message).toContain('"Nope"');
    expect(err.message).toContain('Mine');
    expect(err.message).toContain(starterPresets()[0].name);
  });

  it('builds a look framed for the format', async () => {
    const look = { ground: 'paper', light: 'eucalyptus', scene: 'beam' } as const;
    same((await resolveRequest({ start: { look }, format: 'hero' }, {})).state, normalizeState(lookPreset('Untitled', 'hero', 1200, look)));
    same((await resolveRequest({ start: { look } }, {})).state, normalizeState(lookPreset('Untitled', 'hero', 1200, look)));
    const custom = (await resolveRequest({ start: { look }, format: { width: 1000, height: 500 } }, {})).state;
    expect(custom.export.width).toBe(1000);
    expect(custom.crop.w / custom.crop.h).toBeCloseTo(2, 6);
    expect(custom.crop.target).toBe('');
  });

  it('refuses a look it does not know and lists the choices', async () => {
    const err = await resolveRequest({ start: { look: { ground: 'lava', light: 'lumen', scene: 'orb' } } }, {}).catch((e) => e);
    expect(err).toBeInstanceOf(RequestError);
    expect(err.message).toContain('lava');
    expect(err.message).toContain('cove');
  });

  it('starts from a link', async () => {
    const second = starterPresets()[1];
    same((await resolveRequest({ start: { link: await designLink(second, 'https://x.test/') } }, {})).state, normalizeState(second));
    await expect(resolveRequest({ start: { link: '#d=1.!!!' } }, {})).rejects.toThrow('This link is damaged and cannot be read.');
  });

  it('starts from a whole design', async () => {
    const third = starterPresets()[3];
    same((await resolveRequest({ start: { state: JSON.parse(JSON.stringify(third)) } }, {})).state, normalizeState(third));
    await expect(resolveRequest({ start: { state: 5 } }, {})).rejects.toBeInstanceOf(RequestError);
  });

  it('refuses a start that names nothing or several things', async () => {
    await expect(resolveRequest({ start: {} as never }, {})).rejects.toBeInstanceOf(RequestError);
    await expect(resolveRequest({ start: { preset: 'a', link: 'b' } as never }, {})).rejects.toBeInstanceOf(RequestError);
  });
});

describe('resolveRequest: format and name', () => {
  it('applies a named format', async () => {
    const { state } = await resolveRequest({ format: 'story' }, {});
    expect(state.crop.target).toBe('story');
    expect(state.export.width).toBe(1080);
    expect(state.crop.w / state.crop.h).toBeCloseTo(9 / 16, 6);
  });

  it('refuses an unknown format and a size out of range', async () => {
    const err = await resolveRequest({ format: 'poster' }, {}).catch((e) => e);
    expect(err).toBeInstanceOf(RequestError);
    expect(err.message).toContain('hero');
    await expect(resolveRequest({ format: { width: 8, height: 500 } }, {})).rejects.toBeInstanceOf(RequestError);
    await expect(resolveRequest({ format: { width: 100.5, height: 500 } }, {})).rejects.toBeInstanceOf(RequestError);
    await expect(resolveRequest({ format: { width: 9000, height: 500 } }, {})).rejects.toBeInstanceOf(RequestError);
  });

  it('names the design', async () => {
    expect((await resolveRequest({ name: 'Blog cover' }, {})).state.name).toBe('Blog cover');
  });
});

describe('resolveRequest: changes', () => {
  it('changes only the settings named', async () => {
    const base = (await resolveRequest({}, {})).state;
    const { state, notes } = await resolveRequest({ changes: { glass: { slatWidth: 40 }, post: { grain: 0.1 } } }, {});
    expect(state.glass.slatWidth).toBe(40);
    expect(state.post.grain).toBe(0.1);
    base.glass.slatWidth = 40;
    base.post.grain = 0.1;
    same(state, base);
    expect(notes).toEqual([]);
  });

  it('refuses a setting it does not know, by name', async () => {
    await expect(resolveRequest({ changes: { glass: { slatWidht: 40 } } }, {})).rejects.toThrow('Unknown setting "glass.slatWidht".');
    await expect(resolveRequest({ changes: { glas: { slatWidth: 40 } } }, {})).rejects.toThrow('"glas');
    await expect(resolveRequest({ changes: { glass: 5 } }, {})).rejects.toBeInstanceOf(RequestError);
  });

  it('refuses a value of the wrong kind, by name', async () => {
    const err = await resolveRequest({ changes: { post: { grain: 'high' } } }, {}).catch((e) => e);
    expect(err).toBeInstanceOf(RequestError);
    expect(err.message).toContain('"post.grain"');
  });

  it('refuses settings the server sets itself', async () => {
    await expect(resolveRequest({ changes: { export: { filePattern: 'x' } } }, {})).rejects.toBeInstanceOf(RequestError);
    await expect(resolveRequest({ changes: { name: 'x' } }, {})).rejects.toBeInstanceOf(RequestError);
  });

  it('clamps a number out of range and says so', async () => {
    const { state, notes } = await resolveRequest({ changes: { glass: { ior: 999 } } }, {});
    expect(state.glass.ior).toBe(2.4);
    expect(notes).toEqual(['glass.ior 999 is outside 1 to 2.4; used 2.4.']);
  });

  it('replaces the shapes', async () => {
    const { state } = await resolveRequest({ changes: { shapes: [{ type: 'circle', color: '#ffffff', width: 300 }] } }, {});
    expect(state.shapes).toHaveLength(1);
    expect(state.shapes[0]).toMatchObject({ type: 'circle', color: '#ffffff', width: 300, opacity: 1, motionKey: 0 });
  });

  it('refuses a shape field it does not know, by position', async () => {
    await expect(resolveRequest({ changes: { shapes: [{ kind: 'x' }] } }, {})).rejects.toThrow('"shapes[0].kind"');
    await expect(resolveRequest({ changes: { shapes: [{ id: 'x' }] } }, {})).rejects.toBeInstanceOf(RequestError);
    await expect(resolveRequest({ changes: { shapes: 'none' } }, {})).rejects.toBeInstanceOf(RequestError);
    await expect(resolveRequest({ changes: { shapes: [5] } }, {})).rejects.toBeInstanceOf(RequestError);
  });

  it('refuses size settings alongside a format, which sets them', async () => {
    await expect(resolveRequest({ format: 'hero', changes: { export: { width: 500 } } }, {})).rejects.toBeInstanceOf(RequestError);
    await expect(resolveRequest({ format: 'hero', changes: { crop: { aspect: '1:1' } } }, {})).rejects.toBeInstanceOf(RequestError);
    expect((await resolveRequest({ changes: { export: { width: 500 } } }, {})).state.export.width).toBe(500);
  });

  it('keeps the crop consistent with its ratio after changes', async () => {
    const { state } = await resolveRequest({ changes: { crop: { aspect: '16:9' } } }, {});
    expect(state.crop.w / state.crop.h).toBeCloseTo(16 / 9, 6);
    expect(state.crop.target).toBe('');
  });

  it('does not change the preset it started from', async () => {
    const saved = { Mine: { ...defaultState(), name: 'Mine' } };
    const before = JSON.stringify(saved);
    await resolveRequest({ start: { preset: 'Mine' }, format: 'og', changes: { glass: { slatWidth: 12 } } }, saved);
    expect(JSON.stringify(saved)).toBe(before);
  });
});
