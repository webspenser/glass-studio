import { ASPECTS, LOOP_DURATIONS } from '../state';

/**
 * The settings an agent may change through a design request: what each one
 * means and what values it takes. This one table produces the guide agents
 * read and checks the values they send, so the two cannot disagree.
 *
 * The ranges are copied by hand from the sliders in src/ui/panel.ts. The
 * panel keeps its own copy; when a slider's range changes, change it here too.
 */

export interface SettingSpec {
  path: string;
  meaning: string;
  kind: 'number' | 'boolean' | 'color' | 'choice';
  min?: number;
  max?: number;
  /** A number that must be whole. */
  integer?: boolean;
  choices?: readonly (string | number)[];
}

const num = (path: string, min: number | undefined, max: number | undefined, meaning: string): SettingSpec => ({ path, meaning, kind: 'number', min, max });
const int = (path: string, min: number | undefined, max: number | undefined, meaning: string): SettingSpec => ({ ...num(path, min, max, meaning), integer: true });
const bool = (path: string, meaning: string): SettingSpec => ({ path, meaning, kind: 'boolean' });
const color = (path: string, meaning: string): SettingSpec => ({ path, meaning, kind: 'color' });
const choice = (path: string, choices: readonly (string | number)[], meaning: string): SettingSpec => ({ path, meaning, kind: 'choice', choices });

export const SETTINGS: SettingSpec[] = [
  choice('background.type', ['solid', 'linear', 'radial', 'ambient'], 'background fill: one colour, a linear or radial gradient, or ambient (a base colour with two soft glows)'),
  color('background.color', 'solid colour; gradient start; radial centre; ambient base'),
  color('background.color2', 'gradient end; radial edge; ambient upper-left glow'),
  color('background.color3', 'ambient only: lower-right glow'),
  num('background.angle', -180, 180, 'linear gradient direction in degrees (0 = left to right)'),
  num('background.cx', -0.5, 1.5, 'radial centre x as a fraction of the crop width'),
  num('background.cy', -0.5, 1.5, 'radial centre y as a fraction of the crop height'),
  num('background.radius', 0.05, 2, "radial radius as a fraction of the crop's longer side"),
  bool('background.transparent', 'no background at all (PNG and WebP keep the transparency)'),

  bool('glass.enabled', 'show the glass; off shows the bare shapes'),
  choice('glass.profile', ['flat', 'convex', 'concave'], 'slat cross-section: flat, convex (reeded) or concave (fluted)'),
  num('glass.slatWidth', 4, 400, 'width of one slat in scene units; about 2% of the crop width looks like the brand reference'),
  num('glass.gap', 0, 200, 'gap between slats in scene units'),
  num('glass.offset', -200, 200, 'sideways shift of the whole array in scene units'),
  num('glass.slant', -60, 60, 'shear of the slats within the picture, degrees'),
  num('glass.yaw', -80, 80, 'turn of each slat around its own vertical axis (venetian blind), degrees'),
  num('glass.arrayRotation', -180, 180, 'rotation of the whole array in the picture, degrees (0 = vertical slats)'),
  num('glass.curvature', 0, 1, 'how strongly curved the profile is; higher bends the image more'),
  num('glass.profileShape', 1, 10, 'reed shape: 1 pointed, 2 round, 4 to 8 flat top with tight shoulders'),
  num('glass.ior', 1, 2.4, 'index of refraction; 1.5 is ordinary glass'),
  num('glass.dispersion', 0, 0.2, 'colour fringing at edges'),
  num('glass.roughness', 0, 1, 'frosting; 0 is clear glass'),
  color('glass.tint', 'colour of the glass itself'),
  num('glass.tintStrength', 0, 1, 'how strongly the glass is tinted'),
  num('glass.thickness', 1, 200, 'glass thickness in scene units'),
  num('glass.distance', 0, 400, 'distance from the glass to the shapes behind it; more distance smears them further'),
  num('glass.bevel', 0, 0.5, 'bevel at slat edges as a fraction of slat width'),
  num('glass.bevelHighlight', 0, 2, 'brightness of the bevel edge'),
  num('glass.innerShadow', 0, 1, 'shadow inside each slat edge'),
  num('glass.reflection', 0, 2, 'strength of reflections of the surroundings'),
  num('glass.specular', 0, 3, 'strength of the key light glint'),
  num('glass.shading', 0, 1, 'artistic light and dark shading across each reed (0 = physically neutral)'),
  num('glass.highlight', 0, 2, 'highlight stripe: a thin bright line on every reed that traces bright shapes behind it'),
  num('glass.highlightPos', -0.5, 0.5, 'where the stripe sits across the reed (0 = centre)'),
  num('glass.highlightWidth', 0.01, 0.5, 'stripe width as a fraction of the reed width'),
  color('glass.highlightColor', 'stripe colour'),
  num('glass.seam', 0, 1, 'darkening at the outer edge of every reed, like a groove between reeds'),
  num('glass.seamWidth', 0.005, 0.25, 'seam width per side as a fraction of the reed width'),

  num('lighting.lightAngle', -180, 180, 'direction of the key light in the picture, degrees (0 = from the right, 90 = from below)'),
  num('lighting.lightElevation', 5, 90, 'height of the key light above the picture plane, degrees'),
  num('lighting.envIntensity', 0, 4, 'brightness of the reflected surroundings'),
  num('lighting.envRotation', -180, 180, 'rotation of the reflected surroundings, degrees'),
  num('lighting.caustics', 0, 1.5, 'bright focused light the glass throws onto the background'),
  num('lighting.shadow', 0, 1, 'contact shadow under the slats'),
  num('lighting.shadowSoftness', 0, 80, 'softness of the contact shadow'),

  choice('post.toneMap', ['none', 'aces'], 'none keeps brand colours exact; aces rolls off bright highlights'),
  num('post.exposure', -3, 3, 'overall brightness in stops'),
  num('post.grain', 0, 0.2, 'film grain strength'),
  num('post.grainSize', 0.3, 6, 'film grain size'),

  bool('motion.enabled', 'slow drifting motion; needed for video, and a still then shows one moment of the loop'),
  num('motion.amount', 0, 2, 'how far everything travels'),
  choice('motion.duration', LOOP_DURATIONS, 'loop length in seconds'),
  num('motion.phase', 0, 1, 'the moment of the loop a still shows, 0 to 1; change it for a different arrangement'),
  int('motion.seed', undefined, undefined, 'whole number deciding how the shapes move against each other; change it for a different loop'),
  bool('motion.animateGrain', 'video only: new grain every frame (much larger files)'),
  choice('motion.videoQuality', ['web', 'high'], 'video only: web is a smaller file, high is closest to the still'),

  choice('crop.aspect', Object.keys(ASPECTS), 'crop ratio; set by the request format, change only when no format is given'),
  num('crop.customW', 1, 8192, 'ratio width when aspect is custom'),
  num('crop.customH', 1, 8192, 'ratio height when aspect is custom'),
  num('crop.x', undefined, undefined, 'left edge of the crop in scene units'),
  num('crop.y', undefined, undefined, 'top edge of the crop in scene units'),
  num('crop.w', 1, undefined, 'crop width in scene units; a wider crop shows more of the scene'),
  num('crop.h', 1, undefined, 'crop height in scene units; recomputed from the ratio'),

  num('export.width', 64, 8192, 'output width in pixels; set by the request format'),
  choice('export.format', ['png', 'webp', 'jpeg'], 'image file type'),
  num('export.quality', 0.3, 1, 'WebP and JPEG quality'),
  choice('export.supersample', [1, 2, 3, 4], 'render at this many times the size and scale down, for smoother edges'),
];

/** Settings a design request may not change directly, and why. */
export const NOT_OFFERED: string[] = ['version', 'name', 'crop.visible', 'crop.target', 'export.filePattern'];

/** Paths are Shape field names. */
export const SHAPE_SETTINGS: SettingSpec[] = [
  choice('type', ['circle', 'bar', 'rows'], 'circle, bar (a capsule or rectangle), or rows (a block of staggered bars)'),
  choice('fill', ['solid', 'linear', 'core'], 'solid colour, linear gradient, or core (edge colour to a hot centre colour)'),
  color('color', 'colour; gradient start; core edge colour'),
  color('color2', 'gradient end; core centre colour'),
  num('gradientAngle', -180, 180, "linear gradient direction in the shape's own frame, degrees"),
  num('coreSize', 0.02, 1, "core fill: half-width of the hot core as a fraction of the shape's half-thickness"),
  num('opacity', 0, 1, 'opacity'),
  num('x', undefined, undefined, 'centre x in scene units (the crop is described by crop.x, crop.y, crop.w, crop.h)'),
  num('y', undefined, undefined, 'centre y in scene units (down is positive)'),
  num('width', 4, 6000, 'circle: diameter; bar: length; rows: width of the whole block'),
  num('height', 2, 4000, 'bar: thickness; rows: height of the whole block; ignored for circles'),
  num('roundness', 0, 1, 'bar only: 0 square ends, 1 fully rounded'),
  num('rotation', -180, 180, 'rotation in degrees'),
  num('blur', 0, 200, 'edge softness in scene units'),
  num('glow', 0, 2, 'strength of a soft glow around the shape'),
  num('glowRadius', 4, 600, 'glow radius in scene units'),
  int('rows', 1, 40, 'rows only: number of rows'),
  num('segment', 10, 4000, 'rows only: length of one bar plus its gap'),
  num('stagger', 0, 1, 'rows only: shift of each row against the one above, in segments'),
  num('rowFill', 0.05, 1, 'rows only: bar thickness as a fraction of the row height'),
  num('segmentGap', 0, 0.9, 'rows only: gap between bars as a fraction of the segment'),
  bool('still', 'this shape does not drift when motion is on'),
];

export const SHAPE_NOT_OFFERED: string[] = ['id', 'motionKey'];

export type Checked = { ok: true; value: unknown; clamped: boolean } | { ok: false; reason: string };

/** Check one value against its setting. Numbers outside the range are clamped; anything else wrong is refused. */
export function checkValue(spec: SettingSpec, value: unknown): Checked {
  switch (spec.kind) {
    case 'boolean':
      return typeof value === 'boolean' ? { ok: true, value, clamped: false } : { ok: false, reason: 'must be true or false' };
    case 'color':
      return typeof value === 'string' && /^#[0-9a-fA-F]{6}$/.test(value)
        ? { ok: true, value, clamped: false }
        : { ok: false, reason: 'must be a colour like "#1a2b3c"' };
    case 'choice':
      return spec.choices!.includes(value as string | number)
        ? { ok: true, value, clamped: false }
        : { ok: false, reason: `must be one of ${spec.choices!.map((c) => JSON.stringify(c)).join(', ')}` };
    case 'number': {
      if (typeof value !== 'number' || !Number.isFinite(value)) return { ok: false, reason: 'must be a number' };
      if (spec.integer && !Number.isInteger(value)) return { ok: false, reason: 'must be a whole number' };
      const clamped = Math.min(spec.max ?? Infinity, Math.max(spec.min ?? -Infinity, value));
      return { ok: true, value: clamped, clamped: clamped !== value };
    }
  }
}

export function rangeText(spec: SettingSpec): string {
  if (spec.kind === 'choice') return spec.choices!.join(' | ');
  if (spec.kind !== 'number') return spec.kind === 'color' ? 'colour' : 'true | false';
  if (spec.min !== undefined && spec.max !== undefined) return `${spec.min} to ${spec.max}${spec.integer ? ', whole number' : ''}`;
  if (spec.min !== undefined) return `${spec.min} or more`;
  return spec.integer ? 'whole number' : 'number';
}

const line = (s: SettingSpec): string => `${s.path} (${rangeText(s)}): ${s.meaning}`;

/** The guide an agent reads before writing a design request. */
export function settingsGuide(): string {
  const groups = ['background', 'glass', 'lighting', 'post', 'motion', 'crop', 'export'];
  const out: string[] = [
    'Settings a design request can put in "changes", nested by group (for example { "glass": { "slatWidth": 30 } }).',
    'Lengths are in scene units: the crop is crop.w units wide, so sizes are relative to that. Colours are "#rrggbb".',
  ];
  for (const g of groups) {
    out.push('', `# ${g}`);
    for (const s of SETTINGS) if (s.path.startsWith(g + '.')) out.push(line(s));
  }
  out.push('', '# shapes', 'changes.shapes replaces the whole list of shapes behind the glass. Each shape is an object with these fields; anything left out takes a default.');
  for (const s of SHAPE_SETTINGS) out.push(line(s));
  return out.join('\n');
}
