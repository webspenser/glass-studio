import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { labRenderer, RenderStopped, tooSlow, UNAVAILABLE } from './renderer.ts';
import { fakeRendered } from './testing.ts';

/**
 * The real browser library is replaced by a scripted one, so these tests run
 * the renderer's own handling of a browser that will not start, dies, hangs
 * or reports a bad design.
 */

type Evaluate = () => Promise<unknown>;

const browser = {
  launch: (() => Promise.resolve()) as (binding: unknown, opts: unknown) => Promise<unknown>,
  launchedWith: [] as unknown[],
  closed: 0,
  closeFails: false,
  goto: (() => Promise.resolve()) as (url: string) => Promise<void>,
  wentTo: [] as string[],
  /** What the page says when asked whether it is ready: null means ready. */
  problem: null as string | null,
  /** One entry per render, in order. */
  renders: [] as Evaluate[],
  renderCalls: 0,
};

function fakeBrowser() {
  let evaluations = 0;
  return {
    newPage: async () => ({
      goto: async (url: string) => {
        browser.wentTo.push(url);
        await browser.goto(url);
      },
      waitForFunction: async () => {},
      evaluate: async () => {
        // The first evaluation is the readiness check; the rest are renders.
        if (evaluations++ === 0) return browser.problem;
        const next = browser.renders[browser.renderCalls++];
        if (!next) throw new Error('The test did not script this render.');
        return next();
      },
    }),
    close: async () => {
      browser.closed++;
      if (browser.closeFails) throw new Error('close failed');
    },
  };
}

vi.mock('@cloudflare/playwright', () => ({
  launch: (binding: unknown, opts: unknown) => {
    browser.launchedWith.push(opts);
    return browser.launch(binding, opts);
  },
}));

const ORIGIN = 'https://glass.test';
const OPTS = { siteUrl: `${ORIGIN}/`, preview: 'small' as const };
const good = (name: string): Evaluate => async () => ({ ok: true, value: fakeRendered({ name }) });
const never: Evaluate = () => new Promise(() => {});

beforeEach(() => {
  browser.launch = async () => fakeBrowser();
  browser.launchedWith = [];
  browser.closed = 0;
  browser.closeFails = false;
  browser.goto = async () => {};
  browser.wentTo = [];
  browser.problem = null;
  browser.renders = [];
  browser.renderCalls = 0;
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('opening a cloud browser', () => {
  it('asks for a lab session and loads the site\'s own render page', async () => {
    await labRenderer({}).open(ORIGIN);
    expect(browser.launchedWith).toEqual([{ lab: true }]);
    expect(browser.wentTo).toEqual([`${ORIGIN}/render`]);
  });

  it('reports cloud rendering as unavailable when the browser will not start', async () => {
    browser.launch = async () => {
      throw new Error('no capacity');
    };
    const failure = await labRenderer({}).open(ORIGIN).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(RenderStopped);
    expect((failure as Error).message).toBe(UNAVAILABLE);
  });

  it('closes the browser when the render page does not load', async () => {
    browser.goto = async () => {
      throw new Error('net::ERR_FAILED');
    };
    const failure = await labRenderer({}).open(ORIGIN).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(RenderStopped);
    expect((failure as Error).message).toBe(UNAVAILABLE);
    expect(browser.closed).toBe(1);
  });

  it('closes the browser when the page reports it cannot render', async () => {
    browser.problem = 'The cloud browser has no WebGL2.';
    const failure = await labRenderer({}).open(ORIGIN).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(RenderStopped);
    expect(browser.closed).toBe(1);
  });

  it('still reports unavailable when closing the failed browser also fails', async () => {
    browser.problem = 'The render page did not start.';
    browser.closeFails = true;
    const failure = await labRenderer({}).open(ORIGIN).catch((e: unknown) => e);
    expect((failure as Error).message).toBe(UNAVAILABLE);
  });
});

describe('rendering in a cloud browser', () => {
  it('gives back what the page rendered', async () => {
    browser.renders = [good('hero')];
    const session = await labRenderer({}).open(ORIGIN);
    expect(await session.render({ name: 'hero' }, {}, OPTS)).toEqual(fakeRendered({ name: 'hero' }));
  });

  it('a design the page refuses fails alone, and the session renders the next one', async () => {
    browser.renders = [async () => ({ ok: false, message: 'Width must be 64 to 8192.' }), good('second')];
    const session = await labRenderer({}).open(ORIGIN);
    const failure = await session.render({}, {}, OPTS).catch((e: unknown) => e);
    expect(failure).not.toBeInstanceOf(RenderStopped);
    expect((failure as Error).message).toBe('Width must be 64 to 8192.');
    expect((await session.render({ name: 'second' }, {}, OPTS)).name).toBe('second.png');
  });

  it('stops the session when a render takes too long, and asks the browser for nothing more', async () => {
    browser.renders = [never, good('second')];
    const session = await labRenderer({}, 20).open(ORIGIN);
    const failure = await session.render({}, {}, OPTS).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(RenderStopped);
    expect((failure as Error).message).toBe(tooSlow(20));
    const next = await session.render({ name: 'second' }, {}, OPTS).catch((e: unknown) => e);
    expect(next).toBeInstanceOf(RenderStopped);
    expect((next as Error).message).toBe(UNAVAILABLE);
    expect(browser.renderCalls).toBe(1);
  });

  it('stops the session when the browser dies during a render', async () => {
    browser.renders = [
      async () => {
        throw new Error('Target closed');
      },
      good('second'),
    ];
    const session = await labRenderer({}).open(ORIGIN);
    const failure = await session.render({}, {}, OPTS).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(RenderStopped);
    expect((failure as Error).message).toBe(UNAVAILABLE);
    expect(await session.render({}, {}, OPTS).catch((e: unknown) => e)).toBeInstanceOf(RenderStopped);
    expect(browser.renderCalls).toBe(1);
  });

  it('a render that finishes in time leaves no timer running', async () => {
    vi.useFakeTimers();
    try {
      browser.renders = [good('hero')];
      const session = await labRenderer({}).open(ORIGIN);
      await session.render({ name: 'hero' }, {}, OPTS);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('close shuts the browser, refuses later renders, and does not throw if the browser is already gone', async () => {
    browser.renders = [good('hero')];
    browser.closeFails = true;
    const session = await labRenderer({}).open(ORIGIN);
    await session.close();
    expect(browser.closed).toBe(1);
    expect(await session.render({}, {}, OPTS).catch((e: unknown) => e)).toBeInstanceOf(RenderStopped);
    expect(browser.renderCalls).toBe(0);
  });
});
