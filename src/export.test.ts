import { describe, expect, it } from 'vitest';
import { buildFileName } from './export';
import { defaultState } from './state';

describe('buildFileName', () => {
  it('uses the image extension by default', () => {
    const s = defaultState();
    s.export.format = 'jpeg';
    expect(buildFileName(s).endsWith('.jpg')).toBe(true);
  });
  it('swaps the extension when one is given', () => {
    const s = defaultState();
    s.export.format = 'png';
    const name = buildFileName(s, 'mp4');
    expect(name.endsWith('.mp4')).toBe(true);
    expect(name).toBe(buildFileName(s).replace(/\.png$/, '.mp4'));
  });
});
