import { Shape, StudioState, VIDEO_FPS } from './state';

/**
 * The motion model. `resolveFrame(state, phase)` says where everything is at
 * one point of the loop; nothing else in the app holds motion state.
 *
 * Every movement is a sine that completes a whole number of cycles per loop,
 * so phase 1 is exactly phase 0 and a rendered loop closes with no seam.
 *
 * What moves depends on the type of thing (the earlier Webspenser studio's
 * behaviour): a bar sways across its own length, a circle wobbles, bar rows
 * slide back and forth, and the two ambient background glows wander.
 */

/** Extra per-frame render inputs that are not part of the saved state. */
export interface RenderExtras {
  /** Offsets of the two ambient glows, in crop heights: [x1, y1, x2, y2]. */
  glowOffsets: [number, number, number, number];
  /** Sideways slide of each shape's rows, scene units; same order as state.shapes. 0 for non-rows. */
  rowSlides: number[];
  /** Grain pattern index. 0 = the still's pattern. */
  grainSeed: number;
}

export const NO_EXTRAS: RenderExtras = { glowOffsets: [0, 0, 0, 0], rowSlides: [], grainSeed: 0 };

/**
 * How far things travel, in crop heights, at amount 1 and an 8 second loop.
 * They scale with the loop length, so the peak speed is the same for every
 * loop length; it matches the peak speed of the earlier studio.
 */
export const AMPLITUDE = {
  bar: 0.04,
  circleX: 0.0076,
  circleY: 0.0022,
  rows: 0.014,
  glow1: [0.013, 0.0056] as [number, number],
  glow2: [0.007, 0.006] as [number, number],
};

const TAU = Math.PI * 2;

/** A repeatable value in [0, 1) for a seed and an index (one mulberry32 step). */
export function phaseOffset(seed: number, index: number): number {
  let t = (Math.imul(seed | 0, 0x9e3779b1) + Math.imul((index | 0) + 1, 0x85ebca6b) + 0x6d2b79f5) | 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/**
 * The state to draw at `phase` (any number; it wraps to 0..1), plus the extra
 * render inputs. With motion off this is the same state object, untouched.
 * `frameIndex` picks the grain pattern when grain is animated.
 */
/** Give every shape that has none its list position as motion key. Changes nothing about how they move now. */
export function pinMotionKeys(shapes: Shape[]): void {
  shapes.forEach((s, i) => {
    if (!(s.motionKey >= 0)) s.motionKey = i;
  });
}

/** A motion key for a new shape that no shape in the list uses. */
export function nextMotionKey(shapes: Shape[]): number {
  return shapes.reduce((max, s, i) => Math.max(max, s.motionKey >= 0 ? s.motionKey : i), -1) + 1;
}

export function resolveFrame(state: StudioState, phase: number, frameIndex?: number): { state: StudioState; extras: RenderExtras } {
  const m = state.motion;
  if (!m || !m.enabled) return { state, extras: NO_EXTRAS };

  const p = phase - Math.floor(phase);
  const H = state.crop.h;
  const k = m.amount * (m.duration / 8);
  const angle = (index: number) => TAU * (p + phaseOffset(m.seed, index));

  const rowSlides: number[] = [];
  const shapes = state.shapes.map((s, i) => {
    rowSlides.push(0);
    if (s.still || k === 0) return s;
    const th = angle(s.motionKey >= 0 ? s.motionKey : i);
    if (s.type === 'rows') {
      rowSlides[i] = AMPLITUDE.rows * H * k * Math.sin(th);
      return s;
    }
    if (s.type === 'bar') {
      const r = (s.rotation * Math.PI) / 180;
      const d = AMPLITUDE.bar * H * k * Math.sin(th);
      return { ...s, x: s.x - Math.sin(r) * d, y: s.y + Math.cos(r) * d };
    }
    return {
      ...s,
      x: s.x + AMPLITUDE.circleX * H * k * Math.sin(th),
      y: s.y + AMPLITUDE.circleY * H * k * Math.sin(2 * th),
    };
  });

  let glowOffsets: RenderExtras['glowOffsets'] = [0, 0, 0, 0];
  if (state.background.type === 'ambient' && k !== 0) {
    const a = angle(1000);
    const b = angle(1001);
    glowOffsets = [
      AMPLITUDE.glow1[0] * k * Math.sin(a),
      AMPLITUDE.glow1[1] * k * Math.sin(2 * a),
      AMPLITUDE.glow2[0] * k * Math.sin(b),
      AMPLITUDE.glow2[1] * k * Math.sin(2 * b),
    ];
  }

  const grainSeed = m.animateGrain ? (frameIndex ?? Math.floor(p * m.duration * VIDEO_FPS)) : 0;
  return { state: { ...state, shapes }, extras: { glowOffsets, rowSlides, grainSeed } };
}
