import { execFileSync, spawn } from 'node:child_process';
import { readdir, stat } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { chromium } from 'playwright-core';
import type { Browser, Page } from 'playwright-core';
import { CHROME_LAUNCH } from './chrome.ts';
import type { Config } from './paths.ts';
import { serveDist } from './static.ts';

type Live = { browser: Browser; page: Page; web: { url: string; close(): Promise<void> } };

/**
 * The one browser page the server renders with. It starts on first use,
 * stays warm between calls, runs one call at a time, and is closed after a
 * quiet spell and whenever the server exits.
 */
export class Session {
  private live: Live | null = null;
  private queue: Promise<unknown> = Promise.resolve();
  private idleTimer: NodeJS.Timeout | null = null;
  private closed = false;
  /** Set when the page crashes or closes under us; the browser is then replaced before the next call. */
  private broken = false;

  private cfg: Config;
  private idleMs: number;

  constructor(cfg: Config, idleMs = 300_000) {
    this.cfg = cfg;
    this.idleMs = idleMs;
  }

  /**
   * Run `fn` with the render page. Calls wait their turn.
   *
   * A call that runs past `timeoutMs`, or that leaves the page crashed, takes
   * the browser down with it: the next call starts a fresh one. Without this
   * one stuck render would block every call after it.
   */
  run<T>(fn: (page: Page) => Promise<T>, timeoutMs = 300_000): Promise<T> {
    const result = this.queue.then(async () => {
      if (this.idleTimer) clearTimeout(this.idleTimer);
      let timer: NodeJS.Timeout | undefined;
      try {
        const page = await this.page();
        const tooLong = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new TooLong(timeoutMs)), timeoutMs);
        });
        return await Promise.race([fn(page), tooLong]);
      } catch (e) {
        // The browser's own words for a page that died under the call.
        const died = e instanceof Error && /crash|has been closed|disconnected/i.test(e.message);
        if (e instanceof TooLong || this.broken || died) await this.stop();
        throw e;
      } finally {
        clearTimeout(timer);
        if (this.broken) await this.stop();
        this.idleTimer = setTimeout(() => void this.stop(), this.idleMs);
        this.idleTimer.unref();
      }
    });
    this.queue = result.catch(() => {});
    return result;
  }

  /** Close the browser and the local web server for good. Safe to call more than once. */
  async close(): Promise<void> {
    this.closed = true;
    await this.stop();
  }

  /** A sentence to pass on when the built app is older than its source, else null. */
  async staleNote(): Promise<string | null> {
    try {
      const built = (await stat(join(this.cfg.distDir, 'render.html'))).mtimeMs;
      return (await newestMtime(this.cfg.srcDir)) > built
        ? 'The built app is older than the source; run "npm run build" so renders match your latest changes.'
        : null;
    } catch {
      return null;
    }
  }

  private async stop(): Promise<void> {
    if (this.idleTimer) clearTimeout(this.idleTimer);
    this.idleTimer = null;
    const live = this.live;
    this.live = null;
    this.broken = false;
    if (!live) return;
    await live.browser.close().catch(() => {});
    await live.web.close().catch(() => {});
  }

  private async page(): Promise<Page> {
    if (this.closed) throw new Error('The Glass Studio server is shutting down.');
    if (this.live && !this.broken && !this.live.page.isClosed() && this.live.browser.isConnected()) return this.live.page;
    await this.stop();

    try {
      await stat(join(this.cfg.distDir, 'render.html'));
    } catch {
      throw new Error(`Glass Studio is not built. Run "npm run build" in ${dirname(this.cfg.distDir)}.`);
    }
    const web = await serveDist(this.cfg.distDir);
    let browser: Browser;
    const before = childPids();
    try {
      browser = await chromium.launch(CHROME_LAUNCH);
    } catch (e) {
      await web.close();
      const detail = e instanceof Error ? e.message.split('\n')[0] : String(e);
      throw new Error(`Google Chrome could not be started. Install Chrome to use Glass Studio rendering. (${detail})`);
    }
    guardBrowser(before);
    try {
      const page = await browser.newPage();
      page.setDefaultTimeout(180_000);
      await page.goto(web.url + 'render.html');
      await page.waitForFunction(() => 'glassStudio' in window || 'glassStudioError' in window, undefined, { timeout: 30_000 });
      const problem = await page.evaluate(() => {
        const w = window as unknown as { glassStudio?: { capabilities(): { webgl2: boolean; hdr: boolean } }; glassStudioError?: string };
        if (!w.glassStudio) return w.glassStudioError ?? 'The render page did not start.';
        const caps = w.glassStudio.capabilities();
        if (!caps.webgl2) return 'This Chrome has no WebGL2.';
        if (!caps.hdr) return 'This Chrome has no half-float render targets, so renders would not match the site.';
        return null;
      });
      if (problem) throw new Error(`Glass Studio cannot render in this Chrome: ${problem}`);
      page.on('crash', () => (this.broken = true));
      page.on('close', () => (this.broken = true));
      browser.on('disconnected', () => (this.broken = true));
      this.live = { browser, page, web };
      return page;
    } catch (e) {
      await browser.close().catch(() => {});
      await web.close().catch(() => {});
      throw e;
    }
  }
}

class TooLong extends Error {
  constructor(ms: number) {
    const minutes = Math.round(ms / 6000) / 10;
    super(`Glass Studio took longer than ${ms >= 60_000 ? `${minutes} minutes` : `${ms / 1000} seconds`} and was restarted. Try a smaller size or a lower supersample.`);
  }
}

/** This process's direct children. */
function childPids(): number[] {
  try {
    return execFileSync('pgrep', ['-P', String(process.pid)], { encoding: 'utf8' }).split('\n').filter(Boolean).map(Number);
  } catch {
    return [];
  }
}

/**
 * Make sure the browser cannot outlive this server. A normal exit closes it,
 * but a server that is killed outright never gets the chance, and Chrome
 * then keeps running with nobody to stop it. So a small watcher process
 * waits for either to go away and, if the server went first, stops the
 * browser. `before` is the list of children from before the launch: what is
 * new since then is the browser.
 */
function guardBrowser(before: number[]): void {
  const started = childPids().filter((pid) => !before.includes(pid));
  for (const pid of started) {
    const script = 'while kill -0 "$1" 2>/dev/null && kill -0 "$2" 2>/dev/null; do sleep 1; done; kill -0 "$1" 2>/dev/null || kill -9 "$2" 2>/dev/null';
    try {
      spawn('/bin/sh', ['-c', script, 'glass-studio-watch', String(process.pid), String(pid)], { detached: true, stdio: 'ignore' }).unref();
    } catch {
      /* without the watcher the normal shutdown path still closes the browser */
    }
  }
}

async function newestMtime(dir: string): Promise<number> {
  let newest = 0;
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) newest = Math.max(newest, await newestMtime(path));
    else if (!entry.name.includes('.test.')) newest = Math.max(newest, (await stat(path)).mtimeMs);
  }
  return newest;
}
