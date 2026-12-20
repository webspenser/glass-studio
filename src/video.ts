import type { Renderer } from './renderer/Renderer';
import { buildFileName, outputSize } from './export';
import { resolveFrame } from './motion';
import { MotionSettings, StudioState, VIDEO_FPS, VideoQuality, aspectRatio, cloneState } from './state';

/**
 * Video export: the loop is rendered frame by frame with the still-export
 * renderer and encoded to H.264 in an MP4 by the browser's own encoder
 * (WebCodecs, through Mediabunny). Nothing is captured in real time, so the
 * file has exactly `duration * 30` frames however slow the machine is.
 *
 * Mediabunny is loaded on demand so the image-only path does not pay for it.
 */

/**
 * Encoder quality as an H.264 quantizer (0 to 51, lower is better). Every frame
 * gets the same quality. A bitrate target does not: the encoder starts each file
 * cautiously, so the grain fades in over the first two seconds and a looping clip
 * visibly pulses at the seam.
 */
export const VIDEO_QUANTIZER: Record<VideoQuality, number> = { web: 18, high: 14 };

/** Bitrate in bits per second, used where the browser's encoder has no quantizer mode. */
export const VIDEO_BITRATE: Record<VideoQuality, number> = { web: 4_500_000, high: 16_000_000 };

/**
 * Grain multiplier for web quality. Left at 1: at the web quantizer the five look
 * presets measure 0.7 to 2.2 MB for an 8 s 1920 x 1080 loop, so the grain does not need thinning.
 */
export const WEB_GRAIN_SCALE = 1;

/** Thrown when this browser, or this frame size, cannot be encoded. */
export class VideoUnsupportedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VideoUnsupportedError';
  }
}

/** Thrown when the encoder library itself fails to load (offline, or a tab left open across a deploy). */
export class VideoLibraryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VideoLibraryError';
  }
}

/** A web-quality file above this many bytes gets a notice: it is heavy for a page background. */
export const WEB_SIZE_LIMIT = 5_000_000;

/** H.264 needs even dimensions: the output size, rounded down to even. */
export function videoSize(state: StudioState): { w: number; h: number } {
  const { w, h } = outputSize(state);
  const even = (n: number) => Math.max(16, n - (n % 2));
  return { w: even(w), h: even(h) };
}

export function videoFrameCount(m: MotionSettings): number {
  return Math.round(m.duration * VIDEO_FPS);
}

export function videoGrain(grain: number, quality: VideoQuality): number {
  return quality === 'web' ? grain * WEB_GRAIN_SCALE : grain;
}

/** Whether the encoder settings the browser accepted hold quality constant (see VIDEO_QUANTIZER). */
export function isConstantQuality(config: { bitrateMode?: string } | undefined): boolean {
  return config?.bitrateMode === 'quantizer';
}

/** Whether the colour space the encoder reported is BT.709, the one players assume for HD video. */
export function isBt709(colorSpace: { matrix?: string | null; primaries?: string | null } | undefined): boolean {
  return colorSpace?.matrix === 'bt709' && colorSpace?.primaries === 'bt709';
}

/** Things worth telling the user about a video that was saved but is not quite what they expect. */
export function videoNotices(v: {
  constantQuality: boolean;
  colorSpace: { matrix?: string | null; primaries?: string | null } | undefined;
  bytes: number;
  quality: VideoQuality;
}): string[] {
  const notices: string[] = [];
  if (!v.constantQuality) {
    notices.push('This browser could not hold a constant quality, so the grain may fade in at the start of each loop. Chrome gives the cleanest loop.');
  }
  if (!isBt709(v.colorSpace)) {
    notices.push('This browser did not tag the colours as BT.709, so some players may show them slightly off.');
  }
  if (v.quality === 'web' && v.bytes > WEB_SIZE_LIMIT) {
    notices.push(
      `The file is ${(v.bytes / 1e6).toFixed(1)} MB, large for a page background. Less grain, animate grain off, a shorter loop or a smaller size brings it down.`,
    );
  }
  return notices;
}

type Encoder = typeof import('mediabunny');

/** The encoder library, fetched on first use. A failed fetch is its own error, not "unsupported". */
async function loadEncoder(): Promise<Encoder> {
  return import('mediabunny');
}

export async function canEncodeVideo(w: number, h: number, bitrate: number, load: () => Promise<Encoder> = loadEncoder): Promise<boolean> {
  if (typeof VideoEncoder === 'undefined') return false;
  let mb: Encoder;
  try {
    mb = await load();
  } catch {
    throw new VideoLibraryError('The video encoder could not be loaded. Check the connection, reload the page and try again.');
  }
  try {
    return await mb.canEncodeVideo('avc', { width: w, height: h, quality: new mb.Quality({ bitrate }) });
  } catch {
    return false;
  }
}

export async function exportVideo(
  renderer: Renderer,
  state: StudioState,
  opts: { onProgress?: (done: number, total: number) => void; signal?: AbortSignal } = {},
): Promise<{ blob: Blob; name: string; w: number; h: number; frames: number; constantQuality: boolean; notices: string[] }> {
  // Work from a copy taken now: the scene can still be edited while frames render.
  const clone = cloneState(state);
  const { w, h } = videoSize(clone);
  const quality = clone.motion.videoQuality;
  const bitrate = VIDEO_BITRATE[quality];
  // Checked before anything is rendered, so an unsupported browser fails at once.
  if (!(await canEncodeVideo(w, h, bitrate))) {
    throw new VideoUnsupportedError(
      `This browser cannot encode H.264 video at ${w} × ${h}. Try a smaller output width, or use a current Chrome, Edge or Safari.`,
    );
  }

  const mb = await loadEncoder();
  let constantQuality = false;
  let colorSpace: VideoColorSpaceInit | undefined;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb' } as CanvasRenderingContext2DSettings)!;

  const output = new mb.Output({ format: new mb.Mp4OutputFormat({ fastStart: 'in-memory' }), target: new mb.BufferTarget() });
  // The encoder converts the sRGB canvas to BT.709 video and reports that colour space, which Mediabunny writes into the file.
  // One keyframe for the whole loop: a keyframe redraws the grain, which shows as a faint flicker mid-loop.
  const source = new mb.CanvasSource(canvas, {
    codec: 'avc',
    quality: new mb.Quality({ quantizer: VIDEO_QUANTIZER[quality], bitrate }),
    keyFrameInterval: clone.motion.duration,
    // Where the encoder has no quantizer mode the library falls back to the bitrate; the caller is told.
    onEncoderConfig: (config) => (constantQuality = isConstantQuality(config)),
    onEncodedPacket: (_packet, meta) => (colorSpace ??= meta?.decoderConfig?.colorSpace),
  });
  output.addVideoTrack(source, { frameRate: VIDEO_FPS });
  await output.start();

  clone.post.grain = videoGrain(clone.post.grain, quality);
  const frames = videoFrameCount(clone.motion);
  // The even size can be a pixel off the crop's ratio: fit the rectangle to the video so nothing is stretched.
  const crop = clone.crop;
  const exactH = crop.w / aspectRatio(crop);
  const rectH = (crop.w * h) / w;
  const rect = { x: crop.x, y: crop.y + (exactH - rectH) / 2, w: crop.w, h: rectH };

  try {
    for (let i = 0; i < frames; i++) {
      if (opts.signal?.aborted) throw new DOMException('Video export cancelled', 'AbortError');
      const drawn = resolveFrame(clone, clone.motion.phase + i / frames, i);
      // Mode 2 flattens onto the background colour: H.264 has no alpha.
      const pixels = await renderer.renderExport(drawn.state, rect, w, h, clone.export.supersample, 2, undefined, drawn.extras);
      ctx.putImageData(new ImageData(pixels, w, h), 0, 0);
      await source.add(i / VIDEO_FPS, 1 / VIDEO_FPS);
      opts.onProgress?.(i + 1, frames);
    }
    await output.finalize();
  } catch (err) {
    if (output.state !== 'finalized' && output.state !== 'canceled') await output.cancel().catch(() => {});
    throw err;
  }

  const buffer = (output.target as InstanceType<typeof mb.BufferTarget>).buffer;
  if (!buffer) throw new Error('The encoder produced no video data.');
  const blob = new Blob([buffer], { type: 'video/mp4' });
  const notices = videoNotices({ constantQuality, colorSpace, bytes: blob.size, quality });
  return { blob, name: buildFileName(clone, 'mp4', { w, h }), w, h, frames, constantQuality, notices };
}
