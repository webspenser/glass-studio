import { exportImage } from '../export';
import { designLink, readDesignLink } from '../link';
import { GROUNDS, LIGHTS, SCENES } from '../looks';
import { starterPresets } from '../presets';
import type { Renderer } from '../renderer/Renderer';
import { ExportFormat, FORMATS, StudioState, VIDEO_FPS, cloneState } from '../state';
import { exportVideo } from '../video';
import { DesignRequest, resolveRequest } from './request';
import { settingsGuide } from './settings';

/**
 * What the render page offers the MCP server. The server calls these through
 * the browser; everything here runs the same code the site runs, so a design
 * rendered here is the picture the site would export.
 */

export type PreviewSize = 'none' | 'small' | 'normal';
const PREVIEW_PIXELS: Record<Exclude<PreviewSize, 'none'>, number> = { small: 384, normal: 768 };
const PREVIEW_QUALITY = 0.8;

type Saved = Record<string, unknown>;

export interface Options {
  grounds: { id: string; label: string }[];
  lights: { id: string; label: string }[];
  scenes: { id: string; label: string }[];
  formats: { id: string; label: string; w: number; h: number }[];
  starters: string[];
  saved: string[];
  guide: string;
}

export interface ImageResult {
  name: string;
  mime: string;
  w: number;
  h: number;
  base64: string;
  previewBase64: string | null;
  link: string;
  notes: string[];
  state: StudioState;
}

export interface VideoResult {
  name: string;
  w: number;
  h: number;
  frames: number;
  seconds: number;
  base64: string;
  previewBase64: string | null;
  link: string;
  notes: string[];
  notices: string[];
}

export interface GlassStudioApi {
  buildId: string;
  capabilities(): { webgl2: boolean; hdr: boolean };
  options(savedNames: string[]): Options;
  resolve(req: DesignRequest, saved: Saved, siteUrl: string): Promise<{ state: StudioState; notes: string[]; link: string }>;
  readLink(link: string): Promise<StudioState>;
  renderImage(req: DesignRequest, saved: Saved, opts: { siteUrl: string; fileType?: ExportFormat; preview: PreviewSize }): Promise<ImageResult>;
  renderVideo(req: DesignRequest, saved: Saved, opts: { siteUrl: string; preview: PreviewSize }): Promise<VideoResult>;
}

/** Size of a preview whose longest side is at most `longest`. Never larger than the picture. */
export function previewSize(w: number, h: number, longest: number): { w: number; h: number } {
  const scale = Math.min(1, longest / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * scale)), h: Math.max(1, Math.round(h * scale)) };
}

export function options(savedNames: string[]): Options {
  const labelled = (table: Record<string, { label: string }>) => Object.entries(table).map(([id, v]) => ({ id, label: v.label }));
  return {
    grounds: labelled(GROUNDS),
    lights: labelled(LIGHTS),
    scenes: Object.entries(SCENES).map(([id, label]) => ({ id, label })),
    formats: FORMATS.map((f) => ({ id: f.id, label: f.label, w: f.w, h: f.h })),
    starters: starterPresets().map((p) => p.name),
    saved: savedNames,
    guide: settingsGuide(),
  };
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read the rendered file.'));
    reader.onload = () => resolve(String(reader.result).slice(String(reader.result).indexOf(',') + 1));
    reader.readAsDataURL(blob);
  });
}

/** A small JPEG of a rendered image, for the agent to look at. */
async function makePreview(image: Blob, w: number, h: number, size: PreviewSize): Promise<string | null> {
  if (size === 'none') return null;
  const target = previewSize(w, h, PREVIEW_PIXELS[size]);
  const bitmap = await createImageBitmap(image);
  const canvas = document.createElement('canvas');
  canvas.width = target.w;
  canvas.height = target.h;
  const ctx = canvas.getContext('2d')!;
  // A JPEG has no transparency; show transparent designs on white.
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, target.w, target.h);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, target.w, target.h);
  bitmap.close();
  const blob = await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not make the preview.'))), 'image/jpeg', PREVIEW_QUALITY),
  );
  return blobToBase64(blob);
}

export function createApi(renderer: Renderer, buildId: string): GlassStudioApi {
  return {
    buildId,
    capabilities: () => ({ webgl2: true, hdr: renderer.hdrSupported }),
    options,
    async resolve(req, saved, siteUrl) {
      const { state, notes } = await resolveRequest(req, saved);
      return { state, notes, link: await designLink(state, siteUrl) };
    },
    readLink: (link) => readDesignLink(link),

    async renderImage(req, saved, opts) {
      const { state, notes } = await resolveRequest(req, saved);
      if (opts.fileType) state.export.format = opts.fileType;
      const { blob, name, w, h } = await exportImage(renderer, state);
      return {
        name,
        mime: blob.type,
        w,
        h,
        base64: await blobToBase64(blob),
        previewBase64: await makePreview(blob, w, h, opts.preview),
        link: await designLink(state, opts.siteUrl),
        notes,
        state,
      };
    },

    async renderVideo(req, saved, opts) {
      const { state, notes } = await resolveRequest(req, saved);
      if (!state.motion.enabled) {
        state.motion.enabled = true;
        notes.push('Motion was off in this design; turned on with its saved motion settings.');
      }
      const video = await exportVideo(renderer, state);
      let previewBase64: string | null = null;
      if (opts.preview !== 'none') {
        // The preview is the loop's first moment, rendered as a small still.
        const still = cloneState(state);
        still.export.format = 'jpeg';
        still.export.width = Math.min(still.export.width, 1024);
        still.export.supersample = 1;
        const frame = await exportImage(renderer, still);
        previewBase64 = await makePreview(frame.blob, frame.w, frame.h, opts.preview);
      }
      return {
        name: video.name,
        w: video.w,
        h: video.h,
        frames: video.frames,
        seconds: video.frames / VIDEO_FPS,
        base64: await blobToBase64(video.blob),
        previewBase64,
        link: await designLink(state, opts.siteUrl),
        notes,
        notices: video.notices,
      };
    },
  };
}
