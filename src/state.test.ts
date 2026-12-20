import { describe, expect, it } from 'vitest';
import { starterPresets } from './presets';
import { SHAPE_LIMIT, defaultState, normalizeState } from './state';

/** What a design file or link holds is not trusted: these are the guarantees normalizeState gives. */
describe('normalizeState on untrusted input', () => {
  it('leaves valid designs as they are', () => {
    for (const s of starterPresets()) {
      const once = normalizeState(JSON.parse(JSON.stringify(s)));
      const strip = (x: typeof once) => ({ ...x, shapes: x.shapes.map(({ id: _id, ...rest }) => rest) });
      expect(strip(once)).toEqual(strip({ ...s, shapes: s.shapes.map((sh, i) => ({ ...sh, motionKey: sh.motionKey >= 0 ? sh.motionKey : i })) }));
    }
  });

  it('replaces values of the wrong type with the defaults', () => {
    const d = defaultState();
    const s = normalizeState({
      glass: { slatWidth: 'wide', enabled: 'yes', tint: 5, ior: null, curvature: NaN, distance: Infinity },
      post: { grain: {} },
      background: 'blue',
      lighting: [1, 2],
    });
    expect(s.glass.slatWidth).toBe(d.glass.slatWidth);
    expect(s.glass.enabled).toBe(d.glass.enabled);
    expect(s.glass.tint).toBe(d.glass.tint);
    expect(s.glass.ior).toBe(d.glass.ior);
    expect(s.glass.curvature).toBe(d.glass.curvature);
    expect(s.glass.distance).toBe(d.glass.distance);
    expect(s.post.grain).toBe(d.post.grain);
    expect(s.background).toEqual(d.background);
    expect(s.lighting).toEqual(d.lighting);
  });

  it('drops settings it does not know', () => {
    const s = normalizeState({ glass: { slatWidth: 30, evil: 'x' }, extra: 1 }) as unknown as Record<string, Record<string, unknown>>;
    expect(s.glass.slatWidth).toBe(30);
    expect('evil' in s.glass).toBe(false);
    expect('extra' in s).toBe(false);
  });

  it('keeps the output size within what can be rendered', () => {
    expect(normalizeState({ export: { width: 1e9, supersample: 400, quality: 7 } }).export).toMatchObject({ width: 8192, supersample: 4, quality: 1 });
    expect(normalizeState({ export: { width: -5, supersample: 0, quality: -1 } }).export).toMatchObject({ width: 16, supersample: 1, quality: 0 });
    expect(normalizeState({ export: { supersample: 2.6 } }).export.supersample).toBe(3);
    expect(normalizeState({ export: { format: 'exe' } }).export.format).toBe('png');
  });

  it('keeps the crop a real rectangle', () => {
    const d = defaultState();
    expect(normalizeState({ crop: { w: 0, h: -4 } }).crop).toMatchObject({ w: d.crop.w, h: d.crop.h });
    expect(normalizeState({ crop: { customW: 0, customH: -1 } }).crop).toMatchObject({ customW: d.crop.customW, customH: d.crop.customH });
  });

  it('accepts only a crop ratio it knows, not names every object has', () => {
    for (const aspect of ['toString', 'constructor', '__proto__', 'hasOwnProperty', '2:1']) {
      const s = normalizeState({ crop: { aspect } });
      expect(s.crop.aspect, aspect).toBe(defaultState().crop.aspect);
    }
    expect(normalizeState({ crop: { aspect: '16:9' } }).crop.aspect).toBe('16:9');
  });

  it('keeps crop sizes within sane bounds', () => {
    const d = defaultState();
    expect(normalizeState({ crop: { w: 1e300, h: 5 } }).crop).toMatchObject({ w: d.crop.w, h: d.crop.h });
    expect(normalizeState({ crop: { customW: 1e300, customH: 1 } }).crop).toMatchObject({ customW: d.crop.customW, customH: d.crop.customH });
    expect(normalizeState({ crop: { w: 5000, h: 2500 } }).crop).toMatchObject({ w: 5000, h: 2500 });
  });

  it('keeps no more shapes than can be drawn, and skips things that are not shapes', () => {
    const many = Array.from({ length: 5000 }, () => ({ type: 'circle' }));
    expect(normalizeState({ shapes: many }).shapes).toHaveLength(SHAPE_LIMIT);
    const mixed = normalizeState({ shapes: [5, null, 'x', { type: 'bar', width: 'huge', rows: 1e9, color: 7 }] }).shapes;
    expect(mixed).toHaveLength(1);
    expect(mixed[0].type).toBe('bar');
    expect(mixed[0].width).toBe(defaultState().shapes[0].width);
    expect(mixed[0].rows).toBeLessThanOrEqual(40);
    expect(typeof mixed[0].color).toBe('string');
  });

  it('falls back to a known shape type', () => {
    expect(normalizeState({ shapes: [{ type: 'star' }] }).shapes[0].type).toBe('circle');
  });
});
