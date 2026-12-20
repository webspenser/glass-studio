import type { Renderer, OutputMode } from './renderer/Renderer';
import { resolveFrame } from './motion';
import { FORMATS, StudioState, aspectLabel, aspectRatio } from './state';

export const SIZE_PRESETS: Record<string, number> = {
  '1080': 1080,
  '1920': 1920,
  '2560': 2560,
  '4K (3840)': 3840,
};

const MIME = { png: 'image/png', webp: 'image/webp', jpeg: 'image/jpeg' } as const;
const EXT = { png: 'png', webp: 'webp', jpeg: 'jpg' } as const;

export function outputSize(state: StudioState): { w: number; h: number } {
  const w = Math.max(16, Math.round(state.export.width));
  const h = Math.max(16, Math.round(w / aspectRatio(state.crop)));
  return { w, h };
}

/**
 * Expand the file-name pattern. Tokens: {preset} {target} {ratio} {w} {h} {format} {date} {time}
 * `ext` replaces the image extension and `size` the image size: the video
 * export passes 'mp4' and its own (even) frame size.
 */
export function buildFileName(state: StudioState, ext?: string, size?: { w: number; h: number }): string {
  const { w, h } = size ?? outputSize(state);
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const tokens: Record<string, string> = {
    preset: slug(state.name || 'glass'),
    // Named output format in use (post, banner, hero, ...); the ratio when there is none.
    target: FORMATS.some((f) => f.id === state.crop.target) ? state.crop.target : aspectLabel(state.crop),
    ratio: aspectLabel(state.crop),
    w: String(w),
    h: String(h),
    format: ext ?? state.export.format,
    date: `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`,
    time: `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`,
  };
  const base = (state.export.filePattern || 'webspenser-glass-{target}-{preset}').replace(/\{(\w+)\}/g, (m, k) => tokens[k] ?? m);
  return `${base.replace(/[\\/:*?"<>|]+/g, '-')}.${ext ?? EXT[state.export.format]}`;
}

function slug(s: string): string {
  return s
    .toLowerCase()
    .replace(/\+/g, 'and')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export async function exportImage(
  renderer: Renderer,
  state: StudioState,
  onProgress?: (f: number) => void,
): Promise<{ blob: Blob; name: string; w: number; h: number }> {
  const { w, h } = outputSize(state);
  const fmt = state.export.format;
  // JPEG has no alpha: flatten onto the background colour. PNG/WebP keep alpha.
  const mode: OutputMode = fmt === 'jpeg' ? 2 : 1;
  const crop = state.crop;
  // The still is the motion's current moment. With motion off this is the state itself.
  const drawn = resolveFrame(state, state.motion.phase);
  const pixels = await renderer.renderExport(drawn.state, { x: crop.x, y: crop.y, w: crop.w, h: crop.w / aspectRatio(crop) }, w, h, state.export.supersample, mode, onProgress, drawn.extras);

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { colorSpace: 'srgb' } as CanvasRenderingContext2DSettings)!;
  ctx.putImageData(new ImageData(pixels, w, h), 0, 0);
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Encoding failed'))), MIME[fmt], fmt === 'png' ? undefined : state.export.quality),
  );
  if (fmt === 'webp' && blob.type !== 'image/webp') {
    throw new Error('This browser cannot encode WebP (Safari). Choose PNG or JPEG.');
  }
  return { blob, name: buildFileName(state), w, h };
}

export function downloadBlob(blob: Blob, name: string): void {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
