import { describe, expect, it } from 'vitest';
import { defaultState, makeShape, normalizeState } from './state';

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
