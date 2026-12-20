/**
 * The complete, JSON-serialisable studio state. A preset is exactly one of these
 * objects, so anything added here is automatically saved / loaded / exported.
 *
 * Units: all lengths are "scene units". At zoom 1, one scene unit = one CSS pixel.
 * Export maps the crop rectangle (also in scene units) onto the output pixels, so
 * every size scales with the crop and the image looks identical at any resolution.
 */

export type ShapeType = 'circle' | 'bar';

export interface Shape {
  id: string;
  type: ShapeType;
  color: string; // sRGB hex
  opacity: number; // 0..1
  x: number;
  y: number;
  /** circle: diameter. bar: length (long side). */
  width: number;
  /** bar: thickness (short side). Ignored for circles. */
  height: number;
  /** bar only: 0 = square ends, 1 = fully rounded (capsule). */
  roundness: number;
  rotation: number; // degrees
  /** edge softness / gaussian-ish blur radius in scene units. */
  blur: number;
  /** soft additive glow around the shape. */
  glow: number; // strength 0..2
  glowRadius: number; // scene units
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
}

export interface ExportSettings {
  width: number;
  format: ExportFormat;
  quality: number; // 0..1 for webp/jpeg
  supersample: number; // 1..4
  filePattern: string;
}

export interface StudioState {
  version: 1;
  name: string;
  background: { color: string; transparent: boolean };
  shapes: Shape[];
  glass: GlassSettings;
  lighting: LightingSettings;
  post: PostSettings;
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
    ...partial,
  };
}

export function defaultState(): StudioState {
  return {
    version: 1,
    name: 'Untitled',
    background: { color: '#051b3e', transparent: false },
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
    crop: { visible: true, aspect: '1:1', customW: 5, customH: 4, x: -400, y: -400, w: 800, h: 800 },
    export: { width: 2048, format: 'png', quality: 0.92, supersample: 2, filePattern: '{preset}_{ratio}_{w}x{h}' },
  };
}

/** Deep-merge a loaded (possibly older / partial) preset onto fresh defaults. */
export function normalizeState(raw: unknown): StudioState {
  const d = defaultState();
  if (!raw || typeof raw !== 'object') return d;
  const r = raw as Partial<StudioState>;
  const merge = <T extends object>(base: T, over: unknown): T =>
    over && typeof over === 'object' ? { ...base, ...(over as Partial<T>) } : base;
  return {
    version: 1,
    name: typeof r.name === 'string' ? r.name : d.name,
    background: merge(d.background, r.background),
    shapes: Array.isArray(r.shapes) ? r.shapes.map((s) => makeShape({ ...s, id: newId() })) : d.shapes,
    glass: merge(d.glass, r.glass),
    lighting: merge(d.lighting, r.lighting),
    post: merge(d.post, r.post),
    crop: merge(d.crop, r.crop),
    export: merge(d.export, r.export),
  };
}

export function cloneState(s: StudioState): StudioState {
  return JSON.parse(JSON.stringify(s));
}
