import { describe, expect, it } from 'vitest';
import { NOT_OFFERED, SETTINGS, SHAPE_NOT_OFFERED, SHAPE_SETTINGS, SettingSpec, checkValue, settingsGuide } from './settings';
import { defaultState, makeShape } from '../state';

function leafPaths(obj: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) => {
    if (k === 'shapes' && !prefix) return [];
    const path = prefix ? `${prefix}.${k}` : k;
    return v && typeof v === 'object' ? leafPaths(v as Record<string, unknown>, path) : [path];
  });
}

function valueAt(obj: unknown, path: string): unknown {
  return path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown>)?.[k], obj);
}

const spec = (list: SettingSpec[], path: string): SettingSpec => list.find((s) => s.path === path)!;

describe('settings table', () => {
  it('accounts for every design setting exactly once', () => {
    const offered = SETTINGS.map((s) => s.path);
    const all = leafPaths(defaultState() as unknown as Record<string, unknown>);
    expect([...offered, ...NOT_OFFERED].sort()).toEqual(all.sort());
    expect(new Set(offered).size).toBe(offered.length);
  });

  it('accounts for every shape setting exactly once', () => {
    const offered = SHAPE_SETTINGS.map((s) => s.path);
    expect([...offered, ...SHAPE_NOT_OFFERED].sort()).toEqual(Object.keys(makeShape()).sort());
  });

  it('accepts every default value unchanged', () => {
    const d = defaultState();
    for (const s of SETTINGS) expect(checkValue(s, valueAt(d, s.path)), s.path).toEqual({ ok: true, value: valueAt(d, s.path), clamped: false });
    const shape = makeShape() as unknown as Record<string, unknown>;
    for (const s of SHAPE_SETTINGS) expect(checkValue(s, shape[s.path]), s.path).toEqual({ ok: true, value: shape[s.path], clamped: false });
  });

  it('gives every setting a meaning', () => {
    for (const s of [...SETTINGS, ...SHAPE_SETTINGS]) expect(s.meaning.length, s.path).toBeGreaterThan(3);
  });
});

describe('checkValue', () => {
  it('rejects a value of the wrong type', () => {
    expect(checkValue(spec(SETTINGS, 'glass.ior'), 'high').ok).toBe(false);
    expect(checkValue(spec(SETTINGS, 'glass.ior'), NaN).ok).toBe(false);
    expect(checkValue(spec(SETTINGS, 'glass.enabled'), 1).ok).toBe(false);
  });

  it('clamps a number outside its range', () => {
    const ior = spec(SETTINGS, 'glass.ior');
    expect(checkValue(ior, 999)).toEqual({ ok: true, value: ior.max, clamped: true });
    expect(checkValue(ior, -5)).toEqual({ ok: true, value: ior.min, clamped: true });
  });

  it('rejects a choice that is not offered', () => {
    expect(checkValue(spec(SETTINGS, 'glass.profile'), 'wavy').ok).toBe(false);
    expect(checkValue(spec(SETTINGS, 'glass.profile'), 'concave').ok).toBe(true);
    expect(checkValue(spec(SETTINGS, 'motion.duration'), 5).ok).toBe(false);
  });

  it('refuses a fraction where a whole number is needed', () => {
    expect(checkValue(spec(SETTINGS, 'motion.seed'), 1.5).ok).toBe(false);
    expect(checkValue(spec(SETTINGS, 'motion.seed'), 7)).toEqual({ ok: true, value: 7, clamped: false });
    expect(checkValue(spec(SHAPE_SETTINGS, 'rows'), 2.5).ok).toBe(false);
  });

  it('accepts only six-digit hex colours', () => {
    const c = spec(SETTINGS, 'background.color');
    expect(checkValue(c, 'red').ok).toBe(false);
    expect(checkValue(c, '#fff').ok).toBe(false);
    expect(checkValue(c, '#A0b1C2')).toEqual({ ok: true, value: '#A0b1C2', clamped: false });
  });
});

describe('settingsGuide', () => {
  it('lists design and shape settings one per line', () => {
    const lines = settingsGuide().split('\n');
    expect(lines.some((l) => l.startsWith('glass.slatWidth ('))).toBe(true);
    expect(lines.some((l) => l.startsWith('rotation ('))).toBe(true);
    expect(lines.some((l) => l.startsWith('export.filePattern'))).toBe(false);
  });
});
