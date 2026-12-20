import { describe, expect, it } from 'vitest';
import { defaultState } from './state';
import { VIDEO_BITRATE, VIDEO_QUANTIZER, WEB_GRAIN_SCALE, isConstantQuality, videoFrameCount, videoGrain, videoSize } from './video';

function sized(width: number, w: number, h: number) {
  const s = defaultState();
  s.crop.aspect = 'custom';
  s.crop.customW = w;
  s.crop.customH = h;
  s.export.width = width;
  return s;
}

describe('video helpers', () => {
  it('rounds odd sizes down to even', () => {
    expect(videoSize(sized(1081, 3, 2))).toEqual({ w: 1080, h: 720 });
  });
  it('keeps even sizes', () => {
    expect(videoSize(sized(1920, 1920, 1080))).toEqual({ w: 1920, h: 1080 });
  });
  it('never goes below 16 pixels', () => {
    expect(videoSize(sized(17, 8, 1))).toEqual({ w: 16, h: 16 });
  });
  it('counts frames', () => {
    const m = defaultState().motion;
    expect(videoFrameCount({ ...m, duration: 8 })).toBe(240);
    expect(videoFrameCount({ ...m, duration: 4 })).toBe(120);
    expect(videoFrameCount({ ...m, duration: 12 })).toBe(360);
  });
  it('high quality keeps grain', () => {
    expect(videoGrain(0.05, 'high')).toBe(0.05);
  });
  it('web quality compresses harder than high quality', () => {
    expect(VIDEO_QUANTIZER.web).toBeGreaterThan(VIDEO_QUANTIZER.high);
    expect(VIDEO_BITRATE.web).toBeLessThan(VIDEO_BITRATE.high);
  });
  it('web quality scales grain by WEB_GRAIN_SCALE', () => {
    expect(videoGrain(0.05, 'web')).toBeCloseTo(0.05 * WEB_GRAIN_SCALE);
  });
  it('recognises whether the encoder accepted constant quality', () => {
    expect(isConstantQuality({ bitrateMode: 'quantizer' })).toBe(true);
    expect(isConstantQuality({ bitrateMode: 'variable' })).toBe(false);
    expect(isConstantQuality({})).toBe(false);
    expect(isConstantQuality(undefined)).toBe(false);
  });
});
