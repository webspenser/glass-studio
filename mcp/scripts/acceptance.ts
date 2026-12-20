// End-to-end checks for the Glass Studio MCP server. Drives the real server
// over stdio and the real site in Chrome, and compares what each produces.
//
//   npm run build && npm --prefix mcp run acceptance
//
// Optional: GLASS_STUDIO_BASELINE_DIST=<a dist/ built from main> adds a check
// that the site's own exports are unchanged from that build.
import { execFileSync, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/client';
import { StdioClientTransport } from '@modelcontextprotocol/client/stdio';
import { chromium } from 'playwright-core';
import type { Page } from 'playwright-core';
import { CHROME_LAUNCH } from '../src/chrome.ts';
import { config } from '../src/paths.ts';
import { Session } from '../src/session.ts';
import { serveDist } from '../src/static.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..');
const ENTRY = join(REPO, 'mcp', 'src', 'index.ts');

type Block = { type: string; text?: string; data?: string };
type Result = { content: Block[]; isError?: boolean };

const results: { name: string; ok: boolean; detail: string }[] = [];
/** A check that cannot run here reports why and counts as skipped, not failed. */
class Skip extends Error {}
// ACCEPT_ONLY=11 runs only the checks whose name starts with "11".
const only = process.env.ACCEPT_ONLY;

async function check(name: string, fn: () => Promise<string | void>): Promise<void> {
  if (only && !name.startsWith(only)) return;
  try {
    const detail = (await fn()) ?? '';
    results.push({ name, ok: true, detail });
    console.log(`PASS  ${name}${detail ? '  (' + detail + ')' : ''}`);
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    if (e instanceof Skip) {
      console.log(`SKIP  ${name}: ${detail}`);
      return;
    }
    results.push({ name, ok: false, detail });
    console.log(`FAIL  ${name}: ${detail}`);
  }
}
function expect(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const work = await mkdtemp(join(tmpdir(), 'glass-accept-'));
const outDir = join(work, 'out');
const presetDir = join(work, 'presets');
const site = await serveDist(join(REPO, 'dist'));
const env = { ...process.env, GLASS_STUDIO_SITE_URL: site.url, GLASS_STUDIO_OUTPUT_DIR: outDir, GLASS_STUDIO_PRESET_DIR: presetDir } as Record<string, string>;

const client = new Client({ name: 'acceptance', version: '1' });
await client.connect(new StdioClientTransport({ command: process.execPath, args: [ENTRY], env }));
const call = async (name: string, args: Record<string, unknown> = {}) =>
  (await client.callTool({ name, arguments: args }, { timeout: 300_000 })) as unknown as Result;
const textOf = (r: Result) => r.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n');
const linkIn = (t: string) => t.match(/Open on the site: (\S+)/)?.[1] ?? '';
const pathIn = (t: string) => t.match(/^(?:Design \d+|Video): (.+)$/m)?.[1] ?? '';
const ok = (r: Result, what: string) => {
  expect(!r.isError && !/failed:/.test(textOf(r)), `${what}: ${textOf(r).slice(0, 300)}`);
  return r;
};

const browser = await chromium.launch(CHROME_LAUNCH);
const context = await browser.newContext({ acceptDownloads: true });
await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: new URL(site.url).origin });
const page = await context.newPage();
const pageErrors: string[] = [];
page.on('pageerror', (e) => pageErrors.push(String(e)));

const studioReady = (p: Page) => p.waitForFunction(() => !!(window as any).studio);
async function openOnSite(link: string): Promise<void> {
  await page.goto('about:blank');
  await page.goto(link);
  await studioReady(page);
}
async function download(p: Page, button: string): Promise<Buffer> {
  const [dl] = await Promise.all([p.waitForEvent('download', { timeout: 120_000 }), p.getByRole('button', { name: button }).click()]);
  return readFile(await dl.path());
}
const siteExport = (p: Page = page) => download(p, '⬇  Export image');
const siteSnapshot = () =>
  page.evaluate(() => {
    const s = (window as any).studio.snapshot();
    s.shapes.forEach((x: any) => delete x.id);
    return JSON.stringify(s);
  });
const stripIds = (json: string) => {
  const s = JSON.parse(json);
  s.shapes.forEach((x: any) => delete x.id);
  return JSON.stringify(s);
};
async function serverRender(designs: unknown[], extra: Record<string, unknown> = {}): Promise<{ result: Result; files: Buffer[]; paths: string[] }> {
  const result = ok(await call('glass_render', { designs, preview: 'none', ...extra }), 'glass_render');
  const paths = [...textOf(result).matchAll(/^Design \d+: (.+)$/gm)].map((m) => m[1]);
  return { result, paths, files: await Promise.all(paths.map((p) => readFile(p))) };
}

let starters: string[] = [];
const starterLinks: Record<string, string> = {};
const serverPng: Record<string, Buffer> = {};
const siteJson: Record<string, string> = {};

await check('1 options list the formats and the starter presets', async () => {
  const t = textOf(ok(await call('glass_options'), 'glass_options'));
  for (const f of ['post', 'banner', 'hero', 'cover', 'story', 'og']) expect(t.includes(`${f} (`), `format ${f} missing`);
  starters = (t.match(/^Starter presets: (.+)$/m)?.[1] ?? '').split('; ').filter(Boolean);
  expect(starters.length === 8, `expected 8 starters, got ${starters.length}`);
  expect(t.includes('glass.slatWidth ('), 'settings guide missing');
  return `${starters.length} starters`;
});

await check('2 a server render is byte-identical to the site export, for every starter', async () => {
  for (const name of starters) {
    const link = linkIn(textOf(ok(await call('glass_link', { design: { start: { preset: name } } }), 'glass_link')));
    expect(link.startsWith(site.url + '#d=1.'), `bad link for ${name}`);
    starterLinks[name] = link;
    const { files } = await serverRender([{ start: { link } }], { fileType: 'png' });
    serverPng[name] = files[0];
    await openOnSite(link);
    siteJson[name] = await siteSnapshot();
    const fromSite = await siteExport();
    expect(fromSite.equals(files[0]), `"${name}": server ${files[0].length} bytes, site ${fromSite.length} bytes, contents differ`);
  }
  return `${starters.length} designs`;
});

await check('3 a link reads back to the same design and the same picture', async () => {
  for (const name of starters.slice(0, 3)) {
    const state = JSON.parse(textOf(ok(await call('glass_link', { link: starterLinks[name] }), 'read link')));
    const { files } = await serverRender([{ start: { state } }], { fileType: 'png' });
    expect(files[0].equals(serverPng[name]), `"${name}" rendered from the link's JSON differs`);
  }
});

await check('4 a link copied from the site renders to the site’s own export', async () => {
  await openOnSite(starterLinks[starters[1]]);
  await page.evaluate(() => {
    const st = (window as any).studio;
    st.state.glass.slatWidth = 41;
    st.state.name = 'Edited on the site';
    st.invalidate();
  });
  await page.getByRole('button', { name: 'Copy link' }).click();
  await page.waitForTimeout(300);
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link.startsWith(site.url + '#d=1.'), 'Copy link did not put a link on the clipboard');
  const fromSite = await siteExport();
  const { files, paths } = await serverRender([{ start: { link } }]);
  expect(paths[0].includes('edited-on-the-site'), `unexpected file name ${paths[0]}`);
  expect(fromSite.equals(files[0]), 'server render of the copied link differs from the site export');
});

await check('5 presets move between the folder and the site', async () => {
  const saved = textOf(ok(await call('glass_presets', { action: 'save', name: 'Accept One', design: { start: { preset: starters[2] }, changes: { glass: { slatWidth: 37 } } } }), 'save'));
  const file = join(presetDir, 'accept-one.json');
  expect(saved.includes(file), 'save did not report the file');
  const onDisk = await readFile(file, 'utf8');
  // Folder to site: Import JSON…
  await openOnSite(site.url);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Import JSON…' }).click()]);
  await chooser.setFiles(file);
  await page.waitForFunction(() => (window as any).studio.state.name === 'Accept One');
  const fromGet = textOf(ok(await call('glass_presets', { action: 'get', name: 'Accept One' }), 'get'));
  expect((await siteSnapshot()) === stripIds(fromGet), 'the design on the site differs from the saved preset');
  expect(stripIds(onDisk) === stripIds(fromGet), 'the file differs from what get returns');
  // Site to folder: Export current as JSON, dropped into the folder
  await page.evaluate(() => {
    const st = (window as any).studio;
    st.state.name = 'From The Site';
    st.state.glass.slatWidth = 29;
  });
  const exported = await download(page, 'Export current as JSON');
  await writeFile(join(presetDir, 'from-the-site.json'), exported);
  expect(textOf(await call('glass_presets', { action: 'list' })).includes('From The Site'), 'the dropped file is not listed');
  const siteVersion = await siteExport();
  const { files } = await serverRender([{ start: { preset: 'From The Site' } }]);
  expect(siteVersion.equals(files[0]), 'render from the dropped preset differs from the site export');
  // Saving over it needs overwrite
  expect((await call('glass_presets', { action: 'save', name: 'Accept One', design: {} })).isError === true, 'overwrote without being asked');
});

await check('6 six designs in one call: six files, six previews, little text', async () => {
  const looks = [
    ['cove', 'lumen', 'orb'], ['paper', 'eucalyptus', 'beam'], ['white', 'sandrift', 'bars'],
    ['euc', 'coolWhite', 'orb'], ['cove', 'eucalyptus', 'bars'], ['paper', 'lumen', 'beam'],
  ];
  const designs = looks.map(([ground, light, scene], i) => ({ start: { look: { ground, light, scene } }, format: 'post', name: `six ${i + 1}` }));
  const r = ok(await call('glass_render', { designs }), 'six');
  const images = r.content.filter((b) => b.type === 'image');
  expect(images.length === 6, `${images.length} previews`);
  expect((await readdir(outDir)).filter((f) => f.includes('six-')).length === 6, 'not six files');
  // Each design's link is over a thousand characters; the point is that no image data is in the text.
  expect(textOf(r).length < 12_000, `text is ${textOf(r).length} characters`);
  const sizes = await page.evaluate(
    (list) => Promise.all(list.map(async (b64) => { const bmp = await createImageBitmap(await (await fetch('data:image/jpeg;base64,' + b64)).blob()); return Math.max(bmp.width, bmp.height); })),
    images.map((b) => b.data!),
  );
  expect(sizes.every((s) => s === 768), `preview sizes ${sizes.join(',')}`);
  const bytes = images.reduce((n, b) => n + b.data!.length, 0);
  return `${Math.round(bytes / 1000)} kB of previews, ${textOf(r).length} chars of text`;
});

await check('7 a video call returns a playable H.264 loop', async () => {
  const started = Date.now();
  const r = ok(await call('glass_render_video', { design: { start: { preset: 'Sandrift paper + Eucalyptus beam' } } }), 'video');
  const t = textOf(r);
  const path = pathIn(t);
  const data = await readFile(path);
  expect(data.subarray(4, 8).toString('latin1') === 'ftyp', 'not an MP4 file');
  expect(data.length > 100_000, `only ${data.length} bytes`);
  expect(t.includes('1920 × 1080') && t.includes('8 s') && t.includes('240 frames'), `unexpected report: ${t}`);
  expect(t.includes('Motion was off'), 'did not say motion was turned on');
  expect(r.content.filter((b) => b.type === 'image').length === 1, 'no preview frame');
  let probe = 'ffprobe not found';
  try {
    probe = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-count_frames', '-show_entries', 'stream=codec_name,width,height,nb_read_frames', '-of', 'csv=p=0', path], { encoding: 'utf8' }).trim();
    expect(probe === 'h264,1920,1080,240', `ffprobe says ${probe}`);
  } catch (e) {
    if (!(e as NodeJS.ErrnoException).code) throw e;
  }
  return `${(data.length / 1e6).toFixed(2)} MB in ${((Date.now() - started) / 1000).toFixed(1)} s; ${probe}`;
});

await check('8 opening a link keeps the previous design, and going back restores it exactly', async () => {
  await openOnSite(site.url);
  await page.evaluate(() => {
    const st = (window as any).studio;
    st.state.name = 'My unsaved work';
    st.state.glass.slatWidth = 33;
    st.invalidate();
  });
  await page.waitForTimeout(700); // autosave
  const mine = await siteSnapshot();
  await openOnSite(starterLinks[starters[3]]);
  expect(await page.evaluate(() => location.hash === ''), 'the hash was not cleared');
  expect(await page.evaluate((n) => (window as any).studio.state.name === n, starters[3]), 'the linked design is not shown');
  await page.waitForTimeout(700);
  // A second link, opened while the first is untouched, must not displace my work.
  await page.evaluate((l) => (location.hash = new URL(l).hash), starterLinks[starters[4]]);
  await page.waitForFunction((n) => (window as any).studio.state.name === n, starters[4]);
  // Edits made to the linked design must survive going back.
  await page.evaluate(() => {
    const st = (window as any).studio;
    st.state.glass.slatWidth = 91;
    st.invalidate();
  });
  const editedLinked = await siteSnapshot();
  await page.getByRole('button', { name: 'Go back to my previous design' }).click();
  await page.waitForTimeout(300);
  expect((await siteSnapshot()) === mine, 'going back did not restore the previous design exactly');
  await page.getByRole('button', { name: 'Return to the linked design' }).click();
  await page.waitForTimeout(300);
  expect((await siteSnapshot()) === editedLinked, 'returning to the linked design lost the edits made to it');
  await page.getByRole('button', { name: 'Dismiss' }).click();
  expect(await page.evaluate(() => document.getElementById('notice')!.hidden), 'the notice could not be dismissed');
  await openOnSite(site.url + '#d=1.broken');
  expect((await page.evaluate(() => document.getElementById('error')!.textContent)) === 'This link is damaged and cannot be read.', 'a broken link was not reported');
  expect(pageErrors.length === 0, `page errors: ${pageErrors.join(' | ')}`);
});

// ---- 9: no Chrome left behind. Each run starts its own server by hand so it can be stopped in different ways.
function startServer(): { child: ChildProcess; send(msg: object): void; wait(id: number, ms: number): Promise<any> } {
  const child = spawn(process.execPath, [ENTRY], { env, stdio: ['pipe', 'pipe', 'ignore'] });
  let buffer = '';
  const seen = new Map<number, any>();
  child.stdout!.on('data', (d) => {
    buffer += d;
    for (let nl = buffer.indexOf('\n'); nl >= 0; nl = buffer.indexOf('\n')) {
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      try {
        const msg = JSON.parse(line);
        if (typeof msg.id === 'number') seen.set(msg.id, msg);
      } catch {
        /* not a message */
      }
    }
  });
  return {
    child,
    send: (msg) => void child.stdin!.write(JSON.stringify({ jsonrpc: '2.0', ...msg }) + '\n'),
    async wait(id, ms) {
      for (const until = Date.now() + ms; Date.now() < until; ) {
        if (seen.has(id)) return seen.get(id);
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error(`no reply to message ${id}`);
    },
  };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
function descendants(pid: number): number[] {
  let kids: number[] = [];
  try {
    kids = execFileSync('pgrep', ['-P', String(pid)], { encoding: 'utf8' }).split('\n').filter(Boolean).map(Number);
  } catch {
    /* none */
  }
  return kids.flatMap((k) => [k, ...descendants(k)]);
}
async function leftoverAfter(stop: (child: ChildProcess) => void, midRender: boolean): Promise<string> {
  const s = startServer();
  s.send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'leftover', version: '1' } } });
  await s.wait(1, 10_000);
  s.send({ method: 'notifications/initialized' });
  // A still first, so Chrome is certainly up.
  s.send({ id: 2, method: 'tools/call', params: { name: 'glass_render', arguments: { designs: [{}], preview: 'none' } } });
  await s.wait(2, 60_000);
  const chrome = descendants(s.child.pid!);
  expect(chrome.length > 0, 'the server started no browser');
  if (midRender) {
    s.send({ id: 3, method: 'tools/call', params: { name: 'glass_render_video', arguments: { design: {}, preview: 'none' } } });
    await sleep(3000);
  }
  stop(s.child);
  await sleep(4000);
  const left = [s.child.pid!, ...chrome].filter(alive);
  expect(left.length === 0, `${left.length} of ${chrome.length + 1} processes still running: ${left.join(', ')}`);
  return `${chrome.length} browser processes`;
}

await check('9a SIGTERM in the middle of a video render leaves no Chrome', () => leftoverAfter((c) => c.kill('SIGTERM'), true));
await check('9b closing stdin in the middle of a video render leaves no Chrome', () => leftoverAfter((c) => c.stdin!.end(), true));
await check('9c killing the server outright (SIGKILL) leaves no Chrome', () => leftoverAfter((c) => c.kill('SIGKILL'), false));

await check('10 the site’s own exports are unchanged from the baseline build', async () => {
  const baselineDist = process.env.GLASS_STUDIO_BASELINE_DIST;
  if (!baselineDist) throw new Skip('set GLASS_STUDIO_BASELINE_DIST to a dist/ built from main to run it');
  const baseline = await serveDist(baselineDist);
  const basePage = await context.newPage();
  try {
    // The same procedure on both builds: put the design in through the debug hook, press Export.
    const exportVia = async (p: Page, url: string, json: string) => {
      await p.goto('about:blank');
      await p.goto(url);
      await studioReady(p);
      await p.evaluate((j) => {
        const state = JSON.parse(j);
        state.shapes.forEach((s: any, i: number) => (s.id = 'shape' + i));
        (window as any).studio.setState(state);
      }, json);
      return siteExport(p);
    };
    for (const name of starters) {
      const before = await exportVia(basePage, baseline.url, siteJson[name]);
      const after = await exportVia(page, site.url, siteJson[name]);
      expect(before.equals(after), `"${name}" exports differently from the baseline build`);
      expect(after.equals(serverPng[name]), `"${name}" differs from the server render`);
    }
    return `${starters.length} designs`;
  } finally {
    await basePage.close();
    await baseline.close();
  }
});

await check('11 a hung or crashed render page is replaced, and the next call works', async () => {
  const session = new Session(config(env), 60_000);
  const pageWorks = () => session.run((p) => p.evaluate(() => 'glassStudio' in window));
  try {
    expect((await pageWorks()) === true, 'the page did not start');
    const hung = await session.run((p) => p.evaluate(() => new Promise<never>(() => {})), 1500).then(
      () => 'finished',
      (e: Error) => e.message,
    );
    expect(/took longer than/.test(hung), `a hung call was not stopped: ${hung}`);
    expect((await pageWorks()) === true, 'no working page after a hung call');
    // The call that hits a crash fails; the one after it must get a fresh page.
    const crashed = await session.run((p) => p.goto('chrome://crash').then(() => p.evaluate(() => 1))).then(
      () => 'finished',
      (e: Error) => e.message,
    );
    expect(crashed !== 'finished', 'the page did not crash, so recovery was not tested');
    expect((await pageWorks()) === true, 'no working page after a crash');
  } finally {
    await session.close();
  }
});

await client.close().catch(() => {});
await browser.close();
await site.close();
const failedCount = results.filter((r) => !r.ok).length;
console.log(`\n${results.length - failedCount} of ${results.length} checks run passed. Files: ${work}`);
process.exit(failedCount ? 1 : 0);
