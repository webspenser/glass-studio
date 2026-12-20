import { describe, expect, it } from 'vitest';
import { AMPLITUDE, NO_EXTRAS, nextMotionKey, phaseOffset, pinMotionKeys, resolveFrame } from './motion';
import { defaultState, makeShape, normalizeState } from './state';
import type { StudioState } from './state';

describe('motion state', () => {
  it('defaults to motion off', () => {
    const m = defaultState().motion;
    expect(m).toEqual({ enabled: false, amount: 1, duration: 8, phase: 0, seed: 1, animateGrain: false, videoQuality: 'web' });
  });
  it('shapes are not held still by default', () => {
    expect(makeShape().still).toBe(false);
  });
  it('loads an old preset that has no motion block', () => {
    const s = normalizeState({ name: 'old', shapes: [{ type: 'bar', color: '#fff' }] });
    expect(s.motion.enabled).toBe(false);
    expect(s.shapes[0].still).toBe(false);
  });
  it('keeps motion values from a preset that has them', () => {
    const s = normalizeState({ motion: { enabled: true, duration: 12 } });
    expect(s.motion.enabled).toBe(true);
    expect(s.motion.duration).toBe(12);
    expect(s.motion.amount).toBe(1);
  });
});

const H = 800;
const BAR_ROT = -54.4;

function fixture(over: Partial<StudioState['motion']> = {}): StudioState {
  const s = defaultState();
  Object.assign(s.motion, { enabled: true }, over);
  Object.assign(s.crop, { x: -600, y: -400, w: 1200, h: H });
  s.background.type = 'ambient';
  s.shapes = [
    makeShape({ type: 'bar', x: 10, y: 20, rotation: BAR_ROT }),
    makeShape({ type: 'circle', x: 100, y: -50 }),
    makeShape({ type: 'rows', x: 0, y: 0 }),
    makeShape({ type: 'bar', x: -30, y: 40, still: true }),
  ];
  return s;
}

/** Everything a frame can change, flattened to numbers. */
function numbers(s: StudioState, phase: number): number[] {
  const r = resolveFrame(s, phase);
  return [...r.state.shapes.flatMap((sh) => [sh.x, sh.y]), ...r.extras.glowOffsets, ...r.extras.rowSlides, r.extras.grainSeed];
}

function expectClose(a: number[], b: number[], eps = 1e-9): void {
  expect(a.length).toBe(b.length);
  a.forEach((v, i) => expect(Math.abs(v - b[i])).toBeLessThan(eps));
}

/** Displacement of shape `i` from its base position at a phase. */
function shift(s: StudioState, i: number, phase: number): [number, number] {
  const r = resolveFrame(s, phase).state.shapes[i];
  return [r.x - s.shapes[i].x, r.y - s.shapes[i].y];
}

function maxTravel(s: StudioState, i: number): number {
  let m = 0;
  for (let k = 0; k < 720; k++) m = Math.max(m, Math.hypot(...shift(s, i, k / 720)));
  return m;
}

describe('motion state from a file', () => {
  it('replaces a loop length that is not offered', () => {
    expect(normalizeState({ motion: { enabled: true, duration: 0 } }).motion.duration).toBe(8);
    expect(normalizeState({ motion: { duration: 'x' } }).motion.duration).toBe(8);
    expect(normalizeState({ motion: { duration: 12 } }).motion.duration).toBe(12);
  });
  it('keeps the amount between 0 and 2', () => {
    expect(normalizeState({ motion: { amount: 50 } }).motion.amount).toBe(2);
    expect(normalizeState({ motion: { amount: -1 } }).motion.amount).toBe(0);
    expect(normalizeState({ motion: { amount: 'lots' } }).motion.amount).toBe(1);
  });
  it('wraps the moment into the loop and repairs the rest', () => {
    const m = normalizeState({ motion: { phase: 2.25, seed: 'abc', videoQuality: 'ultra', enabled: 'yes', animateGrain: 1 } }).motion;
    expect(m.phase).toBeCloseTo(0.25);
    expect(m.seed).toBe(1);
    expect(m.videoQuality).toBe('web');
    expect(m.enabled).toBe(false);
    expect(m.animateGrain).toBe(false);
    expect(normalizeState({ motion: { phase: NaN } }).motion.phase).toBe(0);
  });
  it('gives each loaded shape a motion key, keeping keys the file has', () => {
    const s = normalizeState({ shapes: [{ type: 'bar' }, { type: 'bar', motionKey: 7 }, { type: 'circle' }] });
    expect(s.shapes.map((sh) => sh.motionKey)).toEqual([0, 7, 2]);
  });
});

describe('motion keys', () => {
  it('a shape keeps its motion when another shape is deleted or the order changes', () => {
    const s = fixture();
    pinMotionKeys(s.shapes);
    const before = shift(s, 1, 0.3);
    const reordered = { ...s, shapes: [s.shapes[1], s.shapes[0]] };
    expectClose(shift(reordered, 0, 0.3), before);
    const deleted = { ...s, shapes: [s.shapes[1]] };
    expectClose(shift(deleted, 0, 0.3), before);
  });
  it('pinning does not change the motion of shapes that had no key', () => {
    const s = fixture();
    const before = numbers(s, 0.3);
    pinMotionKeys(s.shapes);
    expect(s.shapes.map((sh) => sh.motionKey)).toEqual([0, 1, 2, 3]);
    expectClose(numbers(s, 0.3), before);
  });
  it('hands a new shape a key no other shape has', () => {
    const s = fixture();
    s.shapes[2].motionKey = 9;
    expect(nextMotionKey(s.shapes)).toBe(10);
    expect(nextMotionKey([])).toBe(0);
  });
  it('a new shape starts without a key', () => {
    expect(makeShape().motionKey).toBe(-1);
  });
});

describe('resolveFrame', () => {
  it('returns the same state and no extras when motion is off', () => {
    const s = defaultState();
    const r = resolveFrame(s, 0.37);
    expect(r.state).toBe(s);
    expect(r.extras).toEqual(NO_EXTRAS);
  });

  it('closes the loop: phase 1 equals phase 0', () => {
    const s = fixture();
    expectClose(numbers(s, 1), numbers(s, 0));
  });

  it('wraps phases outside 0..1', () => {
    const s = fixture();
    expectClose(numbers(s, 1.25), numbers(s, 0.25));
    expectClose(numbers(s, -0.75), numbers(s, 0.25));
  });

  it('does not mutate the input state', () => {
    const s = fixture();
    const before = JSON.parse(JSON.stringify(s));
    resolveFrame(s, 0.3);
    expect(s).toEqual(before);
  });

  it('moves a bar only across its length', () => {
    const s = fixture();
    const r = (BAR_ROT * Math.PI) / 180;
    let moved = 0;
    for (let k = 0; k < 16; k++) {
      const [dx, dy] = shift(s, 0, k / 16);
      expect(Math.abs(dx * Math.cos(r) + dy * Math.sin(r))).toBeLessThan(1e-9);
      moved = Math.max(moved, Math.hypot(dx, dy));
    }
    expect(moved).toBeGreaterThan(1);
  });

  it('bar travel matches the amplitude', () => {
    const want = AMPLITUDE.bar * H;
    expect(Math.abs(maxTravel(fixture(), 0) - want) / want).toBeLessThan(0.005);
  });

  it('scales travel with loop length so peak speed is constant', () => {
    const ratio = maxTravel(fixture({ duration: 12 }), 0) / maxTravel(fixture({ duration: 8 }), 0);
    expect(ratio).toBeCloseTo(1.5, 6);
  });

  it('scales travel with amount, and amount 0 is still', () => {
    const ratio = maxTravel(fixture({ amount: 2 }), 0) / maxTravel(fixture({ amount: 1 }), 0);
    expect(ratio).toBeCloseTo(2, 6);
    const zero = fixture({ amount: 0 });
    expect(maxTravel(zero, 0)).toBe(0);
    expect(maxTravel(zero, 1)).toBe(0);
    const ex = resolveFrame(zero, 0.3).extras;
    expect(ex.glowOffsets.every((v) => v === 0)).toBe(true);
    expect(ex.rowSlides.every((v) => v === 0)).toBe(true);
  });

  it('leaves a held-still shape alone', () => {
    const s = fixture();
    expect(shift(s, 3, 0.3)).toEqual([0, 0]);
    expect(resolveFrame(s, 0.3).extras.rowSlides[3]).toBe(0);
  });

  it('moves a circle', () => {
    expect(maxTravel(fixture(), 1)).toBeGreaterThan(1);
  });

  it('slides rows without moving them', () => {
    const s = fixture();
    let m = 0;
    for (let k = 0; k < 720; k++) {
      expect(shift(s, 2, k / 720)).toEqual([0, 0]);
      m = Math.max(m, Math.abs(resolveFrame(s, k / 720).extras.rowSlides[2]));
    }
    const want = AMPLITUDE.rows * H;
    expect(Math.abs(m - want) / want).toBeLessThan(0.005);
  });

  it('moves glows only on an ambient background', () => {
    const s = fixture();
    let m = 0;
    for (let k = 0; k < 16; k++) m = Math.max(m, ...resolveFrame(s, k / 16).extras.glowOffsets.map(Math.abs));
    expect(m).toBeGreaterThan(0.001);
    s.background.type = 'solid';
    for (let k = 0; k < 16; k++) expect(resolveFrame(s, k / 16).extras.glowOffsets).toEqual([0, 0, 0, 0]);
  });

  it('gives shapes different phase offsets, repeatably', () => {
    expect(phaseOffset(1, 0)).not.toBe(phaseOffset(1, 1));
    expect(phaseOffset(1, 0)).toBe(phaseOffset(1, 0));
    expect(phaseOffset(2, 0)).not.toBe(phaseOffset(1, 0));
    for (let i = 0; i < 50; i++) {
      const v = phaseOffset(i, i * 7);
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('grain seed is 0 unless grain is animated', () => {
    expect(resolveFrame(fixture(), 0.5, 7).extras.grainSeed).toBe(0);
    expect(resolveFrame(fixture({ animateGrain: true }), 0.5, 7).extras.grainSeed).toBe(7);
  });

  it('handles a state with no shapes', () => {
    const s = fixture();
    s.shapes = [];
    expect(resolveFrame(s, 0.4).extras.rowSlides).toEqual([]);
  });
});
