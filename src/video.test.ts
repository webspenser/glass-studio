import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultState } from './state';
import { VIDEO_BITRATE, VIDEO_QUANTIZER, WEB_GRAIN_SCALE, WEB_SIZE_LIMIT, VideoLibraryError, canEncodeVideo, isBt709, isConstantQuality, videoNotices, videoFrameCount, videoGrain, videoSize } from './video';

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

describe('video support check', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('says no when the browser has no video encoder', async () => {
    vi.stubGlobal('VideoEncoder', undefined);
    expect(await canEncodeVideo(1920, 1080, 4_500_000)).toBe(false);
  });
  it('reports a failed library load as that, not as an unsupported browser', async () => {
    vi.stubGlobal('VideoEncoder', class {});
    const load = () => Promise.reject(new Error('Failed to fetch dynamically imported module'));
    await expect(canEncodeVideo(1920, 1080, 4_500_000, load)).rejects.toBeInstanceOf(VideoLibraryError);
  });
  it('says no when the encoder rejects the size', async () => {
    vi.stubGlobal('VideoEncoder', class {});
    class Quality {}
    const load = async () => ({ canEncodeVideo: async () => false, Quality });
    expect(await canEncodeVideo(8192, 8192, 4_500_000, load as never)).toBe(false);
  });
});

describe('video notices', () => {
  const good = { constantQuality: true, colorSpace: { matrix: 'bt709', primaries: 'bt709' }, bytes: 2_000_000, quality: 'web' as const };
  it('says nothing about a clean web file', () => {
    expect(videoNotices(good)).toEqual([]);
  });
  it('recognises BT.709 colour', () => {
    expect(isBt709({ matrix: 'bt709', primaries: 'bt709' })).toBe(true);
    expect(isBt709({ matrix: 'smpte170m', primaries: 'bt709' })).toBe(false);
    expect(isBt709({})).toBe(false);
    expect(isBt709(undefined)).toBe(false);
  });
  it('warns when quality was not held constant', () => {
    expect(videoNotices({ ...good, constantQuality: false }).join(' ')).toMatch(/grain may fade in/);
  });
  it('warns when the colours are not tagged BT.709', () => {
    expect(videoNotices({ ...good, colorSpace: undefined }).join(' ')).toMatch(/BT\.709/);
  });
  it('warns when a web file is over the size limit, with its size', () => {
    const n = videoNotices({ ...good, bytes: WEB_SIZE_LIMIT + 1_300_000 }).join(' ');
    expect(n).toMatch(/6\.3 MB/);
    expect(n).toMatch(/grain/);
  });
  it('does not hold a high quality file to the web limit', () => {
    expect(videoNotices({ ...good, quality: 'high', bytes: 40_000_000 })).toEqual([]);
  });
});
