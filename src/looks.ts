import { BRAND } from './brandTokens';
import { Shape, StudioState, makeShape } from './state';

/**
 * "Looks" carried over from the earlier Webspenser fluted glass studio: one
 * light behind reeded glass. A look is a ground (background), a scene (what
 * sits behind the glass) and a light colour pair. `applyLook` rebuilds the
 * background, the shapes and the glass finish from those three choices, sized
 * to the current crop.
 *
 * To add a ground or a light: add an entry below; it appears in the panel.
 */

export interface Ground {
  label: string;
  bg: string; // base colour
  mid: string; // soft glow, upper left
  base: string; // soft glow, lower right
  light: boolean; // light ground: seams and edge shadows are much gentler
}

// Some of these colours come from the earlier studio and are not in the brand
// token list (#0d2a57, #c7b6a4, #ddd1c4, #dfe4eb, #eef1f5, #0b3a2e).
export const GROUNDS: Record<string, Ground> = {
  cove: { label: 'Deep Cove', bg: BRAND.deepCoveDarkest, base: BRAND.deepCoveDark, mid: '#0d2a57', light: false },
  paper: { label: 'Sandrift paper', bg: BRAND.paper, base: '#c7b6a4', mid: '#ddd1c4', light: true },
  white: { label: 'White', bg: BRAND.white, base: '#dfe4eb', mid: '#eef1f5', light: true },
  euc: { label: 'Eucalyptus night', bg: BRAND.deepCoveDarkest, base: '#0b3a2e', mid: BRAND.eucalyptusDark, light: false },
};

export interface LightPair {
  label: string;
  glow: string; // halo colour
  core: string; // hot core colour
}

export const LIGHTS: Record<string, LightPair> = {
  lumen: { label: 'Lumen', glow: BRAND.lumen, core: BRAND.lumenSoft },
  eucalyptus: { label: 'Eucalyptus', glow: BRAND.eucalyptusLight, core: '#d9f2e9' },
  sandrift: { label: 'Sandrift', glow: '#c7b6a4', core: '#f6efe6' },
  coolWhite: { label: 'Cool white', glow: '#e8eef6', core: BRAND.white },
};

export type SceneId = 'beam' | 'orb' | 'bars';
export const SCENES: Record<SceneId, string> = { beam: 'Beam', orb: 'Orb', bars: 'Bars' };

export interface Look {
  ground: string;
  scene: SceneId;
  light: string;
}

/** Flute width of the earlier studio: 22 px per 1000 px of output width. */
export const STUDIO_FLUTE_SHARE = 0.022;

const BEAM_ANGLE = -54.4; // degrees (-0.95 rad in the earlier studio)

/** Mix two sRGB hex colours the way the earlier studio did (in sRGB space). */
export function mixHex(a: string, b: string, t: number): string {
  const p = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const ca = p(a);
  const cb = p(b);
  return '#' + ca.map((v, i) => Math.round(v + (cb[i] - v) * t).toString(16).padStart(2, '0')).join('');
}

/**
 * Glass finish of the earlier studio, scaled to a flute width. Each reed shows
 * what is behind it flipped and squeezed (about -2.2x), with a thin highlight
 * stripe right of centre and a dark seam at each edge.
 */
export function studioGlass(slatWidth: number, lightGround: boolean, light: LightPair): Partial<StudioState['glass']> {
  return {
    profile: 'convex',
    curvature: 0.95,
    profileShape: 2.8,
    ior: 1.5,
    dispersion: 0.01,
    roughness: 0.03,
    tint: '#dfeaff',
    tintStrength: lightGround ? 0.04 : 0.1,
    thickness: slatWidth * 0.243,
    distance: slatWidth * 3.82,
    bevel: 0.05,
    bevelHighlight: 0,
    innerShadow: lightGround ? 0.15 : 0.5,
    reflection: lightGround ? 0.08 : 0.12,
    specular: 0.1,
    shading: lightGround ? 0.15 : 1,
    highlight: 1,
    highlightPos: 0.27,
    highlightWidth: 0.11,
    highlightColor: mixHex(light.core, '#ffffff', 0.4),
    seam: lightGround ? 0.15 : 0.49,
    seamWidth: 0.06,
  };
}

function beam(cx: number, cy: number, W: number, H: number, light: LightPair, strength = 1): Shape {
  return makeShape({
    type: 'bar',
    fill: 'core',
    color: light.glow,
    color2: light.core,
    coreSize: 0.2,
    opacity: 0.82 * strength,
    x: cx,
    y: cy,
    width: Math.hypot(W, H) * 1.6,
    height: H * 0.19,
    roundness: 1,
    rotation: BEAM_ANGLE,
    blur: H * 0.1,
    glow: 0,
  });
}

/** Shapes for a scene, laid out inside the crop rectangle. */
export function sceneShapes(scene: SceneId, crop: { x: number; y: number; w: number; h: number }, ground: Ground, light: LightPair): Shape[] {
  const { x, y, w: W, h: H } = crop;
  const cx = x + W / 2;
  const cy = y + H / 2;
  if (scene === 'orb') {
    return [
      beam(cx, cy, W, H, light, 0.3),
      makeShape({
        type: 'circle',
        fill: 'core',
        color: light.glow,
        color2: light.core,
        coreSize: 0.5,
        x: x + W * 0.62,
        y: cy,
        width: H * 0.52,
        blur: H * 0.0075,
        glow: 0.35,
        glowRadius: H * 0.157,
      }),
    ];
  }
  if (scene === 'bars') {
    // Seven rows of long bars per crop height, with extra rows and width
    // outside the crop so refraction never runs out of bars.
    return [
      makeShape({
        type: 'rows',
        color: mixHex(ground.mid, ground.base, 0.4),
        opacity: 0.85,
        x: cx,
        y: cy,
        width: W * 2,
        height: (H * 11) / 7,
        rows: 11,
        segment: H / 0.9,
        stagger: 0.37,
        rowFill: 0.56,
        segmentGap: 0.03,
        roundness: 0,
        rotation: 0,
        blur: H * 0.003,
        glow: 0,
      }),
      beam(cx, cy, W, H, light),
    ];
  }
  return [beam(cx, cy, W, H, light)];
}

/** Rebuild background, shapes and glass finish from a look. Keeps crop, export and flute layout. */
export function applyLook(state: StudioState, look: Look): void {
  const ground = GROUNDS[look.ground] ?? GROUNDS.cove;
  const light = LIGHTS[look.light] ?? LIGHTS.lumen;
  Object.assign(state.background, { type: 'ambient', color: ground.bg, color2: ground.mid, color3: ground.base, transparent: false });
  state.shapes = sceneShapes(look.scene, state.crop, ground, light);
  state.shapes.forEach((s, i) => (s.motionKey = i));
  Object.assign(state.glass, studioGlass(state.glass.slatWidth, ground.light, light));
  // envRotation puts the key strip light on the right shoulder of each reed.
  Object.assign(state.lighting, { lightAngle: -160, lightElevation: 50, caustics: 0.1, shadow: ground.light ? 0.12 : 0.3, envRotation: -86 });
  Object.assign(state.post, { grain: 0.05, grainSize: 1 });
}
