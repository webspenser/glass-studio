/**
 * The complete, JSON-serialisable studio state. A preset is exactly one of these
 * objects, so anything added here is automatically saved / loaded / exported.
 *
 * Units: all lengths are "scene units". At zoom 1, one scene unit = one CSS pixel.
 * Export maps the crop rectangle (also in scene units) onto the output pixels, so
 * every size scales with the crop and the image looks identical at any resolution.
 */

export type ShapeType = 'circle' | 'bar' | 'rows';

export interface Shape {
  id: string;
  type: ShapeType;
  color: string; // sRGB hex
  opacity: number; // 0..1
  x: number;
  y: number;
  /** circle: diameter. bar: length (long side). rows: width of the whole block. */
  width: number;
  /** bar: thickness (short side). rows: height of the whole block. Ignored for circles. */
  height: number;
  /** bar only: 0 = square ends, 1 = fully rounded (capsule). */
  roundness: number;
  rotation: number; // degrees
  /** edge softness / gaussian-ish blur radius in scene units. */
  blur: number;
  /** soft additive glow around the shape. */
  glow: number; // strength 0..2
  glowRadius: number; // scene units
  /** fill: solid colour, linear gradient across the shape, or "core" (edge colour -> centre colour). */
  fill: ShapeFill;
  /** second gradient colour (linear: end colour; core: centre colour). */
  color2: string;
  /** linear gradient direction in the shape's own frame, degrees. */
  gradientAngle: number;
  /** core fill: half-width of the hot core, as a fraction of the shape's half-thickness (0..1). */
  coreSize: number;
  /** rows only: number of rows in the block. */
  rows: number;
  /** rows only: length of one bar plus its gap, scene units. */
  segment: number;
  /** rows only: how far each row is shifted against the one above, in segments (0..1). */
  stagger: number;
  /** rows only: bar thickness as a fraction of the row height (0..1). */
  rowFill: number;
  /** rows only: gap between bars in a row, as a fraction of the segment (0..1). */
  segmentGap: number;
  /** hold still: this shape does not drift when motion is on. */
  still: boolean;
  /**
   * Which strand of the motion this shape follows. Kept with the shape so that
   * deleting or reordering other shapes does not change how this one moves.
   * -1 means not assigned yet: the shape then uses its position in the list.
   */
  motionKey: number;
}

export type ShapeFill = 'solid' | 'linear' | 'core';

export type BackgroundType = 'solid' | 'linear' | 'radial' | 'ambient';

/**
 * Background fill. Gradient geometry is relative to the crop rectangle
 * (0..1), so it stays framed the same way when you move or resize the crop.
 */
export interface Background {
  type: BackgroundType;
  color: string; // solid colour / gradient start (radial: centre)
  color2: string; // gradient end (radial: edge; ambient: upper-left glow)
  color3: string; // ambient only: lower-right glow
  angle: number; // linear: direction in degrees (0 = left -> right)
  cx: number; // radial centre, fraction of crop width
  cy: number; // radial centre, fraction of crop height
  radius: number; // radial radius, fraction of the crop's longer side
  transparent: boolean;
}

export type GlassProfile = 'flat' | 'convex' | 'concave';

export interface GlassSettings {
  enabled: boolean;
  slatWidth: number;
  gap: number;
  /** horizontal phase offset of the whole array, scene units. */
  offset: number;
  /** shear of slats within the image plane, degrees. */
  slant: number;
  /** rotation of each slat around its own vertical axis (venetian blind), degrees. */
  yaw: number;
  /** rotation of the whole array in the image plane, degrees. */
  arrayRotation: number;
  profile: GlassProfile;
  /** how strongly curved the reeded/fluted profile is, 0..1. */
  curvature: number;
  /** reed cross-section shape: 1 = pointed, 2 = round, 4-8 = flat top with tight shoulders. */
  profileShape: number;
  ior: number;
  dispersion: number;
  roughness: number;
  tint: string;
  tintStrength: number;
  thickness: number;
  /** distance from the back of the glass to the background plane. */
  distance: number;
  bevel: number; // 0..0.5 fraction of slat width
  bevelHighlight: number;
  innerShadow: number;
  reflection: number;
  specular: number;
  /** artistic light/dark shading across each reed (0 = physically neutral). */
  shading: number;
  /**
   * Highlight stripe: a thin bright line at a fixed place on every reed. Its
   * brightness follows the scene directly behind it (not the refracted image),
   * so it traces the true outline of bright shapes across the reeds.
   */
  highlight: number; // strength 0..2
  highlightPos: number; // -0.5..0.5 across the reed (0 = centre)
  highlightWidth: number; // fraction of the reed width
  highlightColor: string;
  /** Seam: darkens the outer edge of every reed, like a groove between reeds. */
  seam: number; // 0..1, perceptual darkening at the very edge
  seamWidth: number; // fraction of the reed width, per side
}

export interface LightingSettings {
  /** direction of the key light in the image plane, degrees (0 = from the right, 90 = from below). */
  lightAngle: number;
  lightElevation: number; // degrees above the image plane
  envIntensity: number;
  envRotation: number; // degrees
  caustics: number;
  shadow: number;
  shadowSoftness: number;
}

export type ToneMap = 'none' | 'aces';

export interface PostSettings {
  toneMap: ToneMap;
  exposure: number; // stops
  grain: number;
  grainSize: number;
}

export type ExportFormat = 'png' | 'webp' | 'jpeg';

export interface CropSettings {
  visible: boolean;
  aspect: string; // '1:1', '16:9', ..., 'custom'
  customW: number;
  customH: number;
  x: number; // scene units (top-left)
  y: number;
  w: number;
  h: number;
  /** id of the named output format in use ('' = none). See FORMATS. */
  target: string;
}

export interface ExportSettings {
  width: number;
  format: ExportFormat;
  quality: number; // 0..1 for webp/jpeg
  supersample: number; // 1..4
  filePattern: string;
}

export type VideoQuality = 'web' | 'high';
/** Loop lengths offered for motion, in seconds. */
export const LOOP_DURATIONS = [4, 6, 8, 12] as const;
export const VIDEO_FPS = 30;

/**
 * Slow drifting motion. Everything completes a whole number of cycles per
 * loop, so a loop always closes exactly. See src/motion.ts.
 */
export interface MotionSettings {
  enabled: boolean;
  /** scales how far everything travels, 0..2. */
  amount: number;
  /** loop length in seconds, one of LOOP_DURATIONS. */
  duration: number;
  /** the moment on screen, 0..1 through the loop. */
  phase: number;
  /** decides how the shapes are offset against each other. */
  seed: number;
  /** video only: a new grain pattern every frame (much larger files). */
  animateGrain: boolean;
  videoQuality: VideoQuality;
}

export interface StudioState {
  version: 1;
  name: string;
  background: Background;
  shapes: Shape[];
  glass: GlassSettings;
  lighting: LightingSettings;
  post: PostSettings;
  motion: MotionSettings;
  crop: CropSettings;
  export: ExportSettings;
}

export const ASPECTS: Record<string, [number, number] | null> = {
  '1:1': [1, 1],
  '4:3': [4, 3],
  '3:4': [3, 4],
  '16:9': [16, 9],
  '9:16': [9, 16],
  '3:2': [3, 2],
  '21:9': [21, 9],
  custom: null,
};

/** Named output formats: picking one sets the crop ratio and the output width. */
export interface OutputFormat {
  id: string;
  label: string;
  w: number;
  h: number;
}
export const FORMATS: OutputFormat[] = [
  { id: 'post', label: 'LinkedIn post', w: 1200, h: 1200 },
  { id: 'banner', label: 'LinkedIn banner', w: 1584, h: 396 },
  { id: 'hero', label: 'Web hero 16:9', w: 1920, h: 1080 },
  { id: 'cover', label: 'Cover art (letter, top half)', w: 2550, h: 1650 },
  { id: 'story', label: 'Story 9:16', w: 1080, h: 1920 },
  { id: 'og', label: 'Link preview', w: 1200, h: 630 },
];

export function aspectRatio(c: CropSettings): number {
  const a = ASPECTS[c.aspect];
  if (a) return a[0] / a[1];
  return Math.max(0.01, c.customW) / Math.max(0.01, c.customH);
}

export function aspectLabel(c: CropSettings): string {
  return c.aspect === 'custom' ? `${c.customW}x${c.customH}` : c.aspect.replace(':', 'x');
}

let idCounter = 0;
export function newId(): string {
  idCounter++;
  return `s${Date.now().toString(36)}${idCounter}`;
}

export function makeShape(partial: Partial<Shape> = {}): Shape {
  return {
    id: newId(),
    type: 'circle',
    color: '#ffffff',
    opacity: 1,
    x: 0,
    y: 0,
    width: 360,
    height: 90,
    roundness: 1,
    rotation: 0,
    blur: 0,
    glow: 0.25,
    glowRadius: 120,
    fill: 'solid',
    color2: '#ffffff',
    gradientAngle: 90,
    coreSize: 0.3,
    rows: 7,
    segment: 400,
    stagger: 0.37,
    rowFill: 0.56,
    segmentGap: 0.03,
    still: false,
    motionKey: -1,
    ...partial,
  };
}

export function defaultState(): StudioState {
  return {
    version: 1,
    name: 'Untitled',
    background: { type: 'solid', color: '#051b3e', color2: '#020a18', color3: '#041531', angle: 0, cx: 0.5, cy: 0.5, radius: 0.75, transparent: false },
    shapes: [makeShape({ color: '#f4c542' })],
    glass: {
      enabled: true,
      slatWidth: 64,
      gap: 0,
      offset: 0,
      slant: 0,
      yaw: 0,
      arrayRotation: 0,
      profile: 'convex',
      curvature: 0.85,
      profileShape: 2,
      ior: 1.5,
      dispersion: 0.03,
      roughness: 0.08,
      tint: '#e8f4ff',
      tintStrength: 0.15,
      thickness: 24,
      distance: 60,
      bevel: 0.06,
      bevelHighlight: 0.5,
      innerShadow: 0.35,
      reflection: 0.6,
      specular: 0.6,
      shading: 0,
      highlight: 0,
      highlightPos: 0.27,
      highlightWidth: 0.11,
      highlightColor: '#fff7e0',
      seam: 0,
      seamWidth: 0.06,
    },
    lighting: {
      lightAngle: -60,
      lightElevation: 50,
      envIntensity: 1,
      envRotation: 0,
      caustics: 0.35,
      shadow: 0.25,
      shadowSoftness: 12,
    },
    post: { toneMap: 'none', exposure: 0, grain: 0.04, grainSize: 1.2 },
    motion: { enabled: false, amount: 1, duration: 8, phase: 0, seed: 1, animateGrain: false, videoQuality: 'web' },
    crop: { visible: true, aspect: '1:1', customW: 5, customH: 4, x: -400, y: -400, w: 800, h: 800, target: '' },
    export: { width: 2048, format: 'png', quality: 0.92, supersample: 2, filePattern: 'webspenser-glass-{target}-{preset}' },
  };
}

/** The renderer draws at most this many shapes (MAX_SHAPES in src/renderer/Renderer.ts). */
export const SHAPE_LIMIT = 16;

/** Settings that take one of a fixed set of words. Anything else falls back to the default. */
const CHOICES: Record<string, readonly string[]> = {
  'background.type': ['solid', 'linear', 'radial', 'ambient'],
  'glass.profile': ['flat', 'convex', 'concave'],
  'post.toneMap': ['none', 'aces'],
  'export.format': ['png', 'webp', 'jpeg'],
  'shape.type': ['circle', 'bar', 'rows'],
  'shape.fill': ['solid', 'linear', 'core'],
};

/**
 * Lay loaded values over the defaults, keeping only settings that exist and
 * hold the right kind of value. A design can come from a file or a link
 * written by anyone, so nothing in it is taken on trust.
 */
function mergeTyped<T extends object>(group: string, base: T, over: unknown): T {
  if (!over || typeof over !== 'object' || Array.isArray(over)) return base;
  const out = { ...base } as Record<string, unknown>;
  const from = over as Record<string, unknown>;
  for (const key of Object.keys(out)) {
    const v = from[key];
    if (typeof v !== typeof out[key]) continue;
    if (typeof v === 'number' && !Number.isFinite(v)) continue;
    const choices = CHOICES[`${group}.${key}`];
    if (choices && !choices.includes(v as string)) continue;
    out[key] = v;
  }
  return out as T;
}

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** Merge a loaded (possibly older, partial or hand-written) design onto fresh defaults. */
export function normalizeState(raw: unknown): StudioState {
  const d = defaultState();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Partial<StudioState>;

  const shapes = Array.isArray(r.shapes)
    ? r.shapes
        .filter((s) => s && typeof s === 'object' && !Array.isArray(s))
        .slice(0, SHAPE_LIMIT)
        .map((s, i) => {
          const shape = mergeTyped('shape', makeShape(), s);
          shape.id = newId();
          shape.motionKey = validMotionKey(s.motionKey) ? s.motionKey : i;
          shape.rows = clamp(Math.round(shape.rows), 1, 40);
          return shape;
        })
    : d.shapes;

  const crop = mergeTyped('crop', d.crop, r.crop);
  // A crop must be a real rectangle of a sensible size, or nothing can be framed or drawn.
  const sane = (v: number, max: number) => v > 0 && v <= max;
  if (!sane(crop.w, 1e6) || !sane(crop.h, 1e6)) Object.assign(crop, { w: d.crop.w, h: d.crop.h });
  if (!sane(crop.customW, 1e5) || !sane(crop.customH, 1e5)) Object.assign(crop, { customW: d.crop.customW, customH: d.crop.customH });
  // hasOwn, not `in`: every object also answers to names like "toString".
  if (!Object.hasOwn(ASPECTS, crop.aspect)) crop.aspect = d.crop.aspect;

  // Output size is what a render costs: keep it within what can be rendered.
  const exp = mergeTyped('export', d.export, r.export);
  exp.width = clamp(exp.width, 16, 8192);
  exp.supersample = clamp(Math.round(exp.supersample), 1, 4);
  exp.quality = clamp(exp.quality, 0, 1);

  return {
    version: 1,
    name: typeof r.name === 'string' ? r.name : d.name,
    background: mergeTyped('background', d.background, r.background),
    shapes,
    glass: mergeTyped('glass', d.glass, r.glass),
    lighting: mergeTyped('lighting', d.lighting, r.lighting),
    post: mergeTyped('post', d.post, r.post),
    motion: sanitizeMotion(mergeTyped('motion', d.motion, r.motion), d.motion),
    crop,
    export: exp,
  };
}

function validMotionKey(k: unknown): k is number {
  return typeof k === 'number' && Number.isInteger(k) && k >= 0;
}

/** Motion values from a file can be anything; out-of-range ones would give NaN positions or runaway speed. */
function sanitizeMotion(m: MotionSettings, d: MotionSettings): MotionSettings {
  const num = (v: unknown, fallback: number) => (typeof v === 'number' && Number.isFinite(v) ? v : fallback);
  const phase = num(m.phase, d.phase);
  return {
    enabled: m.enabled === true,
    amount: Math.min(2, Math.max(0, num(m.amount, d.amount))),
    duration: (LOOP_DURATIONS as readonly number[]).includes(m.duration) ? m.duration : d.duration,
    phase: phase - Math.floor(phase),
    seed: Number.isInteger(m.seed) ? m.seed : d.seed,
    animateGrain: m.animateGrain === true,
    videoQuality: m.videoQuality === 'high' ? 'high' : 'web',
  };
}

export function cloneState(s: StudioState): StudioState {
  return JSON.parse(JSON.stringify(s));
}
