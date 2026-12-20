import { describe, expect, it } from 'vitest';
import { applyFormat, applySize } from './format';
import { cloneState, defaultState } from './state';

describe('applyFormat', () => {
  it('sets the crop ratio, the output width and the format name, keeping area and centre', () => {
    const s = defaultState();
    expect(applyFormat(s, 'hero')).toBe(true);
    expect(s.crop.target).toBe('hero');
    expect(s.crop.aspect).toBe('custom');
    expect(s.crop.customW).toBe(1920);
    expect(s.crop.customH).toBe(1080);
    expect(s.export.width).toBe(1920);
    expect(s.crop.w / s.crop.h).toBeCloseTo(16 / 9, 6);
    expect(s.crop.w * s.crop.h).toBeCloseTo(640000, 3);
    expect(s.crop.x + s.crop.w / 2).toBeCloseTo(0, 6);
    expect(s.crop.y + s.crop.h / 2).toBeCloseTo(0, 6);
  });

  it('changes nothing for a format it does not know', () => {
    const s = defaultState();
    const before = cloneState(s);
    expect(applyFormat(s, 'nope')).toBe(false);
    expect(s).toEqual(before);
  });
});

describe('applySize', () => {
  it('sets a custom size with no named format', () => {
    const s = defaultState();
    applyFormat(s, 'hero');
    applySize(s, 1000, 500);
    expect(s.crop.target).toBe('');
    expect(s.crop.w / s.crop.h).toBeCloseTo(2, 6);
    expect(s.export.width).toBe(1000);
  });
});
