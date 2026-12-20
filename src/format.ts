import { CropSettings, FORMATS, StudioState, aspectRatio } from './state';

/**
 * Picking an output format, shared by the panel and by design requests from
 * agents, so both frame a design the same way.
 */

/** Keep crop.h consistent with the chosen aspect ratio, keeping the crop's area. */
export function enforceCropAspect(c: CropSettings, anchor: 'center' | 'topleft' = 'center'): void {
  const ar = aspectRatio(c);
  const area = c.w * c.h;
  const w = Math.sqrt(area * ar);
  const h = w / ar;
  if (anchor === 'center') {
    c.x += (c.w - w) / 2;
    c.y += (c.h - h) / 2;
  }
  c.w = w;
  c.h = h;
}

/** Apply a named output format: crop ratio and output width in one step. False when the id is unknown. */
export function applyFormat(state: StudioState, formatId: string): boolean {
  const fm = FORMATS.find((x) => x.id === formatId);
  if (!fm) return false;
  setSize(state, fm.w, fm.h, fm.id);
  return true;
}

/** Apply a custom output size with no named format. */
export function applySize(state: StudioState, w: number, h: number): void {
  setSize(state, w, h, '');
}

function setSize(state: StudioState, w: number, h: number, target: string): void {
  const c = state.crop;
  c.target = target;
  c.aspect = 'custom';
  c.customW = w;
  c.customH = h;
  state.export.width = w;
  enforceCropAspect(c, 'center');
}
