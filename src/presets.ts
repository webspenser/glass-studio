import { BRAND } from './brandTokens';
import { FORMATS, StudioState, defaultState, makeShape, normalizeState, cloneState } from './state';
import { GROUNDS, LIGHTS, Look, STUDIO_FLUTE_SHARE, applyLook, studioGlass } from './looks';

/**
 * Starter presets shipped with the app. To add one, copy a block below, change
 * `name` and whatever settings you want, and it appears in the preset list.
 * (Anything you leave out falls back to `defaultState()`.)
 */
export function starterPresets(): StudioState[] {
  const deepCove = defaultState();
  deepCove.name = 'Deep Cove + Lumen circle';
  deepCove.background.color = BRAND.deepCove;
  deepCove.shapes = [
    makeShape({ type: 'circle', color: BRAND.lumen, x: 40, y: 10, width: 420, glow: 0.35, glowRadius: 160 }),
  ];
  Object.assign(deepCove.glass, {
    slatWidth: 56,
    gap: 0,
    profile: 'convex',
    curvature: 0.9,
    ior: 1.52,
    dispersion: 0.035,
    roughness: 0.06,
    tint: '#dfeaff',
    tintStrength: 0.12,
    thickness: 26,
    distance: 70,
  });

  const eucalyptus = defaultState();
  eucalyptus.name = 'Eucalyptus + white circle';
  eucalyptus.background.color = BRAND.eucalyptus;
  eucalyptus.shapes = [
    makeShape({ type: 'circle', color: BRAND.white, x: -30, y: 0, width: 380, glow: 0.2, glowRadius: 140 }),
  ];
  Object.assign(eucalyptus.glass, {
    slatWidth: 72,
    gap: 0,
    profile: 'concave',
    curvature: 0.75,
    ior: 1.48,
    dispersion: 0.025,
    roughness: 0.12,
    tint: '#eafff6',
    tintStrength: 0.18,
    thickness: 22,
    distance: 55,
  });
  eucalyptus.lighting.caustics = 0.25;

  const bars = defaultState();
  bars.name = 'Paper bars, slanted';
  bars.background.color = BRAND.paper;
  bars.shapes = [
    makeShape({ type: 'bar', color: BRAND.deepCove, x: -60, y: -90, width: 520, height: 110, roundness: 1, rotation: -20, glow: 0 }),
    makeShape({ type: 'bar', color: BRAND.eucalyptus, x: 80, y: 110, width: 420, height: 90, roundness: 0, rotation: -20, glow: 0 }),
  ];
  Object.assign(bars.glass, { slatWidth: 40, slant: 12, profile: 'convex', roughness: 0.15, tintStrength: 0.08, curvature: 1 });
  bars.lighting.shadow = 0.35;
  bars.crop.aspect = '4:3';
  bars.crop.w = 880;
  bars.crop.h = 660;
  bars.crop.x = -440;
  bars.crop.y = -330;

  // Tuned to match a reference banner from the earlier studio: a soft Lumen
  // beam seen through strong convex reeds. The glass sits far from the
  // background, so each reed shows the beam inverted and squeezed into a steep
  // streak; the highlight stripe redraws the beam's true diagonal on top.
  const diagonal = defaultState();
  diagonal.name = 'Deep Cove + Lumen diagonal banner';
  const cove = GROUNDS.cove;
  Object.assign(diagonal.background, { type: 'ambient', color: cove.bg, color2: cove.mid, color3: cove.base });
  diagonal.shapes = [
    makeShape({ type: 'bar', fill: 'core', color: BRAND.lumen, color2: BRAND.lumenSoft, coreSize: 0.2, opacity: 0.82, x: 40, y: 0, width: 2400, height: 160, roundness: 1, rotation: -55, blur: 85, glow: 0 }),
  ];
  Object.assign(diagonal.glass, { slatWidth: 57.6, gap: 0 }, studioGlass(57.6, false, LIGHTS.lumen));
  // envRotation puts the key strip light on the right shoulder of each reed.
  Object.assign(diagonal.lighting, { lightAngle: -160, lightElevation: 50, caustics: 0.1, shadow: 0.3, envRotation: -86 });
  Object.assign(diagonal.post, { grain: 0.05, grainSize: 1 });
  Object.assign(diagonal.crop, { aspect: 'custom', customW: 193, customH: 75, x: -965, y: -375, w: 1930, h: 750 });
  diagonal.export.width = 1930;

  // Looks from the earlier studio: one per ground and per light colour.
  const paperBeam = lookPreset('Sandrift paper + Eucalyptus beam', 'hero', 1440, { ground: 'paper', scene: 'beam', light: 'eucalyptus' });
  const whiteOrb = lookPreset('White + Sandrift orb', 'post', 900, { ground: 'white', scene: 'orb', light: 'sandrift' });
  const eucBars = lookPreset('Eucalyptus night + Cool white bars', 'og', 1200, { ground: 'euc', scene: 'bars', light: 'coolWhite' });
  const coveOrb = lookPreset('Deep Cove + Lumen orb', 'post', 900, { ground: 'cove', scene: 'orb', light: 'lumen' });

  return [deepCove, eucalyptus, bars, diagonal, coveOrb, paperBeam, whiteOrb, eucBars];
}

/**
 * A design built from a look, framed for a named output format or a custom
 * pixel size. `cropW` is the crop width in scene units.
 */
export function lookPreset(name: string, format: string | { w: number; h: number }, cropW: number, look: Look): StudioState {
  const s = defaultState();
  s.name = name;
  const f = typeof format === 'string' ? FORMATS.find((x) => x.id === format)! : { ...format, id: '' };
  const cropH = (cropW * f.h) / f.w;
  Object.assign(s.crop, { aspect: 'custom', customW: f.w, customH: f.h, x: -cropW / 2, y: -cropH / 2, w: cropW, h: cropH, target: f.id });
  s.export.width = f.w;
  s.glass.slatWidth = Math.round(cropW * STUDIO_FLUTE_SHARE * 10) / 10;
  s.glass.gap = 0;
  applyLook(s, look);
  return s;
}

const STORAGE_KEY = 'fluted-glass-studio.presets.v1';
const LAST_KEY = 'fluted-glass-studio.last.v1';

export function loadUserPresets(): StudioState[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.map(normalizeState) : [];
  } catch {
    return [];
  }
}

export function saveUserPresets(list: StudioState[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
}

export function saveLastSession(s: StudioState): void {
  try {
    localStorage.setItem(LAST_KEY, JSON.stringify(s));
  } catch {
    /* storage full / private mode: ignore */
  }
}

export function loadLastSession(): StudioState | null {
  try {
    const raw = localStorage.getItem(LAST_KEY);
    return raw ? normalizeState(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

export function downloadJSON(data: unknown, filename: string): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** Opens a file dialog and returns the parsed presets (accepts one preset or an array). */
export function importJSONFile(): Promise<StudioState[]> {
  return new Promise((resolve, reject) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'application/json,.json';
    input.onchange = async () => {
      const f = input.files?.[0];
      if (!f) return resolve([]);
      try {
        const parsed = JSON.parse(await f.text());
        const list = Array.isArray(parsed) ? parsed : [parsed];
        resolve(list.map(normalizeState));
      } catch (e) {
        reject(e);
      }
    };
    input.click();
  });
}

// ---------------------------------------------------------------- randomize

const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(arr: readonly T[]): T => arr[Math.floor(Math.random() * arr.length)];

const BG_CHOICES = [BRAND.deepCove, BRAND.deepCoveDark, BRAND.deepCoveDarkest, BRAND.eucalyptus, BRAND.eucalyptusDark, BRAND.paper, BRAND.paperLight];
const FG_CHOICES = [BRAND.lumen, BRAND.lumenSoft, BRAND.white, BRAND.eucalyptusLight, BRAND.sand, BRAND.eucalyptus, BRAND.deepCove, BRAND.coveLight];

/** Randomise look within ranges that stay tasteful. Keeps crop + export settings. */
export function randomize(current: StudioState): StudioState {
  const s = cloneState(current);
  s.name = 'Random';
  s.background.color = pick(BG_CHOICES);
  if (Math.random() < 0.5) {
    s.background.type = Math.random() < 0.6 ? 'radial' : 'linear';
    s.background.color2 = pick(BG_CHOICES.filter((c) => c !== s.background.color));
    s.background.angle = rand(-180, 180);
    s.background.cx = rand(0.2, 0.8);
    s.background.cy = rand(0.2, 0.8);
    s.background.radius = rand(0.5, 1.1);
  } else {
    s.background.type = 'solid';
  }
  const fgPool = FG_CHOICES.filter((c) => c !== s.background.color);
  const cx = s.crop.x + s.crop.w / 2;
  const cy = s.crop.y + s.crop.h / 2;
  const scale = Math.min(s.crop.w, s.crop.h);
  const n = Math.random() < 0.55 ? 1 : Math.random() < 0.7 ? 2 : 3;
  s.shapes = [];
  for (let i = 0; i < n; i++) {
    const type = Math.random() < 0.55 ? 'circle' : 'bar';
    s.shapes.push(
      makeShape({
        type,
        color: pick(fgPool),
        x: cx + rand(-0.22, 0.22) * scale,
        y: cy + rand(-0.22, 0.22) * scale,
        width: type === 'circle' ? rand(0.3, 0.6) * scale : rand(0.5, 0.9) * scale,
        height: rand(0.08, 0.18) * scale,
        roundness: Math.random() < 0.6 ? 1 : rand(0, 0.4),
        rotation: type === 'bar' ? rand(-60, 60) : 0,
        blur: Math.random() < 0.25 ? rand(2, 30) : 0,
        glow: rand(0, 0.45),
        glowRadius: rand(60, 200),
        fill: Math.random() < 0.3 ? 'core' : 'solid',
        color2: BRAND.white,
      }),
    );
  }
  const g = s.glass;
  g.profile = pick(['convex', 'convex', 'concave', 'flat'] as const);
  g.slatWidth = Math.round(rand(28, 110));
  g.gap = Math.random() < 0.7 ? 0 : Math.round(rand(2, 16));
  g.slant = Math.random() < 0.7 ? 0 : rand(-20, 20);
  g.yaw = Math.random() < 0.8 ? 0 : rand(-35, 35);
  g.arrayRotation = Math.random() < 0.75 ? 0 : pick([90, -15, 15, 45, -45]);
  g.curvature = rand(0.5, 1);
  g.ior = rand(1.42, 1.62);
  g.dispersion = rand(0, 0.06);
  g.roughness = rand(0, 0.3);
  g.shading = Math.random() < 0.5 ? 0 : rand(0.3, 1);
  g.profileShape = Math.random() < 0.5 ? 2 : rand(1.6, 4);
  g.tintStrength = rand(0, 0.3);
  g.thickness = rand(14, 40);
  g.distance = rand(30, 110);
  s.lighting.caustics = rand(0, 0.6);
  s.lighting.shadow = rand(0, 0.45);
  s.lighting.lightAngle = rand(-150, -30);
  return s;
}
