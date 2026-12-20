import { afterEach, describe, expect, it, vi } from 'vitest';
import { yieldToLoop } from './yield';

/** Wait one turn of the event loop without a timer (Node's setImmediate; the test runs in Node). */
const nextTask = () => new Promise<void>((resolve) => (globalThis as unknown as { setImmediate: (f: () => void) => void }).setImmediate(resolve));

describe('yieldToLoop', () => {
  afterEach(() => vi.useRealTimers());
  it('resolves without waiting on a timer, so a background tab does not slow it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'setInterval'] });
    let done = false;
    const p = yieldToLoop().then(() => (done = true));
    // Timers never advance here; only a non-timer task can finish this.
    await nextTask();
    await nextTask();
    expect(done).toBe(true);
    await p;
  });
  it('lets other queued work run first', async () => {
    const order: string[] = [];
    const p = yieldToLoop().then(() => order.push('after'));
    queueMicrotask(() => order.push('microtask'));
    await p;
    expect(order).toEqual(['microtask', 'after']);
  });
});
