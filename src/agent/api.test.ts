import { describe, expect, it } from 'vitest';
import { options, previewSize } from './api';
import { starterPresets } from '../presets';
import { FORMATS } from '../state';

describe('previewSize', () => {
  it('scales the longest side down to the limit', () => {
    expect(previewSize(1920, 1080, 768)).toEqual({ w: 768, h: 432 });
    expect(previewSize(1080, 1920, 384)).toEqual({ w: 216, h: 384 });
  });

  it('never scales up', () => {
    expect(previewSize(300, 200, 768)).toEqual({ w: 300, h: 200 });
  });

  it('keeps a very wide picture at least one pixel tall', () => {
    expect(previewSize(8000, 4, 384)).toEqual({ w: 384, h: 1 });
  });
});

describe('options', () => {
  it('lists what a design request can choose from', () => {
    const o = options(['Mine']);
    expect(o.formats).toEqual(FORMATS.map((f) => ({ id: f.id, label: f.label, w: f.w, h: f.h })));
    expect(o.saved).toEqual(['Mine']);
    expect(o.starters).toEqual(starterPresets().map((p) => p.name));
    expect(o.grounds.map((g) => g.id)).toContain('cove');
    expect(o.lights.map((l) => l.id)).toContain('lumen');
    expect(o.scenes.map((s) => s.id)).toEqual(['beam', 'orb', 'bars']);
    expect(o.guide).toContain('glass.slatWidth');
  });
});
