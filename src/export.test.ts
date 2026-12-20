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
  it('names a video with the video size and format', () => {
    const s = defaultState();
    s.export.filePattern = 'clip-{w}x{h}-{format}';
    s.export.format = 'png';
    expect(buildFileName(s, 'mp4', { w: 1080, h: 720 })).toBe('clip-1080x720-mp4.mp4');
  });
});
