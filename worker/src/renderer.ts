/**
 * Rendering in the cloud. There is no second renderer: a Cloudflare browser
 * opens the site's own /render page and calls the same code the site runs.
 * The browser is a "lab" session, the only kind with WebGL2; it draws in
 * software, so a render takes seconds where a desktop takes milliseconds.
 */

export interface Rendered {
  name: string;
  mime: string;
  w: number;
  h: number;
  base64: string;
  previewBase64: string | null;
  link: string;
  notes: string[];
}

export interface RenderOptions {
  siteUrl: string;
  fileType?: 'png' | 'webp' | 'jpeg';
  preview: 'none' | 'small' | 'normal';
}

export interface RenderSession {
  render(req: unknown, saved: Record<string, unknown>, opts: RenderOptions): Promise<Rendered>;
  close(): Promise<void>;
}

export interface Renderer {
  open(origin: string): Promise<RenderSession>;
}

/**
 * The browser is gone or stuck, so nothing more can be rendered in this
 * session. Any other error from a render is about that one design only.
 */
export class RenderStopped extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RenderStopped';
  }
}

export const UNAVAILABLE = 'Cloud rendering is unavailable right now.';
export const tooSlow = (timeoutMs: number) =>
  `This design took longer than ${Math.round(timeoutMs / 1000)} seconds to render in the cloud. Try a smaller size or a lower supersample.`;

const LOAD_TIMEOUT_MS = 30_000;

/** What the render page reports back for one design. */
type PageAnswer = { ok: true; value: Rendered } | { ok: false; message: string };

export function labRenderer(browserBinding: unknown, timeoutMs = 120_000): Renderer {
  return {
    async open(origin) {
      let browser: import('@cloudflare/playwright').Browser;
      let page: import('@cloudflare/playwright').Page;
      try {
        // Imported here so that nothing else in the Worker, and no test, loads the browser library.
        const { launch } = await import('@cloudflare/playwright');
        browser = await launch(browserBinding as import('@cloudflare/playwright').BrowserWorker, { lab: true });
      } catch (e) {
        console.error('Cloud browser did not start:', e);
        throw new RenderStopped(UNAVAILABLE);
      }
      try {
        page = await browser.newPage();
        await page.goto(`${origin}/render`, { timeout: LOAD_TIMEOUT_MS });
        await page.waitForFunction(() => 'glassStudio' in globalThis || 'glassStudioError' in globalThis, undefined, { timeout: LOAD_TIMEOUT_MS });
        const problem = await page.evaluate(() => {
          const w = globalThis as unknown as { glassStudio?: { capabilities(): { webgl2: boolean } }; glassStudioError?: string };
          if (!w.glassStudio) return w.glassStudioError ?? 'The render page did not start.';
          return w.glassStudio.capabilities().webgl2 ? null : 'The cloud browser has no WebGL2.';
        });
        if (problem) throw new Error(problem);
      } catch (e) {
        console.error('Cloud render page did not start:', e);
        await browser.close().catch(() => {});
        throw new RenderStopped(UNAVAILABLE);
      }

      let stopped = false;
      return {
        async render(req, saved, opts) {
          if (stopped) throw new RenderStopped(UNAVAILABLE);
          let timer: ReturnType<typeof setTimeout> | undefined;
          const late = new Promise<'late'>((resolve) => {
            timer = setTimeout(() => resolve('late'), timeoutMs);
          });
          const work = page
            .evaluate(
              async ({ req, saved, opts }): Promise<PageAnswer> => {
                type Api = { renderImage(req: unknown, saved: unknown, opts: unknown): Promise<Rendered & { state?: unknown }> };
                try {
                  const r = await (globalThis as unknown as { glassStudio: Api }).glassStudio.renderImage(req, saved, opts);
                  const { name, mime, w, h, base64, previewBase64, link, notes } = r;
                  return { ok: true, value: { name, mime, w, h, base64, previewBase64, link, notes } };
                } catch (e) {
                  return { ok: false, message: e instanceof Error ? e.message : String(e) };
                }
              },
              { req, saved, opts },
            )
            .catch((e: unknown): 'died' => {
              console.error('Cloud browser failed during a render:', e);
              return 'died';
            });
          const answer = await Promise.race([work, late]);
          clearTimeout(timer);
          if (answer === 'late') {
            stopped = true;
            throw new RenderStopped(tooSlow(timeoutMs));
          }
          if (answer === 'died') {
            stopped = true;
            throw new RenderStopped(UNAVAILABLE);
          }
          if (!answer.ok) throw new Error(answer.message);
          return answer.value;
        },
        async close() {
          stopped = true;
          await browser.close().catch(() => {});
        },
      };
    },
  };
}
