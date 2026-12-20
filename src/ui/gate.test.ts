import { describe, expect, it } from 'vitest';
import { createGate } from './gate';

describe('createGate', () => {
  it('ignores a second start while the first is still running', async () => {
    const run = createGate();
    let started = 0;
    let finish!: () => void;
    const job = () => {
      started++;
      return new Promise<string>((resolve) => (finish = () => resolve('done')));
    };
    const first = run(job);
    const second = run(job);
    expect(started).toBe(1);
    expect(await second).toBeUndefined();
    finish();
    expect(await first).toBe('done');
  });
  it('opens again after the job ends, even when it throws', async () => {
    const run = createGate();
    await expect(run(async () => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
    expect(await run(async () => 'next')).toBe('next');
  });
});
