import { mkdtemp, readFile, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { McpServer } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import type { Config } from './paths.ts';
import { registerTools } from './tools.ts';
import type { Studio } from './tools.ts';

const FULL = Buffer.from('full-size image bytes that must never reach the agent').toString('base64');
const PREVIEW = Buffer.from('preview').toString('base64');
const VIDEO = Buffer.from('video bytes').toString('base64');

type Block = { type: string; text?: string; data?: string; mimeType?: string };
type Result = { content: Block[]; isError?: boolean };

async function setup(over: Partial<Studio> = {}, stale: string | null = null) {
  const root = await mkdtemp(join(tmpdir(), 'glass-tools-'));
  const cfg: Config = { outputDir: join(root, 'out'), presetDir: join(root, 'presets'), siteUrl: 'https://site.test/', distDir: '', srcDir: '' };
  const calls: { method: string; args: unknown[] }[] = [];
  const studio: Studio = {
    staleNote: async () => stale,
    async call(method, ...args) {
      calls.push({ method, args });
      const req = args[0] as { name?: string; start?: { preset?: string } };
      if (req?.start?.preset === 'X') throw new Error('No preset named "X".');
      const name = req?.name ?? 'design';
      switch (method) {
        case 'options':
          return { grounds: [{ id: 'cove', label: 'Deep Cove' }], lights: [{ id: 'lumen', label: 'Lumen' }], scenes: [{ id: 'orb', label: 'Orb' }], formats: [{ id: 'hero', label: 'Web hero', w: 1920, h: 1080 }], starters: ['Starter one'], saved: args[0], guide: 'glass.slatWidth (4 to 400): width' };
        case 'resolve':
          return { state: { name, glass: { slatWidth: 20 } }, notes: [], link: `https://site.test/#d=1.${name}` };
        case 'readLink':
          return { name: 'From link', glass: { slatWidth: 5 } };
        case 'renderImage':
          return { name: `${name}.png`, mime: 'image/png', w: 1920, h: 1080, base64: FULL, previewBase64: PREVIEW, link: `https://site.test/#d=1.${name}`, notes: ['glass.ior 999 is outside 1 to 2.4; used 2.4.'], state: {} };
        case 'renderVideo':
          return { name: `${name}.mp4`, w: 1920, h: 1080, frames: 240, seconds: 8, base64: VIDEO, previewBase64: PREVIEW, link: 'https://site.test/#d=1.v', notes: [], notices: ['Saved at web quality.'] };
      }
    },
    ...over,
  };
  const server = new McpServer({ name: 'glass-studio', version: 'test' });
  registerTools(server, { cfg, studio });
  const client = new Client({ name: 'test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  await client.connect(a);
  const call = async (name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as unknown as Result;
  return { cfg, calls, call, client };
}

const texts = (r: Result) => r.content.filter((b) => b.type === 'text').map((b) => b.text!);
const images = (r: Result) => r.content.filter((b) => b.type === 'image');

describe('tools', () => {
  it('are the five documented ones', async () => {
    const { client } = await setup();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['glass_link', 'glass_options', 'glass_preset_save', 'glass_presets', 'glass_render', 'glass_render_video']);
  });

  it('each tool says whether it only reads and whether a repeat is safe', async () => {
    const { client } = await setup();
    const { tools } = await client.listTools();
    const hints = Object.fromEntries(tools.map((t) => [t.name, t.annotations]));
    const reads = { readOnlyHint: true, openWorldHint: false };
    const renders = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
    expect(hints.glass_options).toEqual(reads);
    expect(hints.glass_link).toEqual(reads);
    expect(hints.glass_render).toEqual(renders);
    expect(hints.glass_render_video).toEqual(renders);
    expect(hints.glass_presets).toEqual(reads);
    expect(hints.glass_preset_save).toEqual({ readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false });
  });

  it('the design input matches the shared schema', async () => {
    const { client } = await setup();
    const { tools } = await client.listTools();
    const render = tools.find((t) => t.name === 'glass_render')!;
    const items = (render.inputSchema as unknown as { properties: { designs: { items: unknown } } }).properties.designs.items;
    const shared = JSON.parse(await readFile(new URL('../../shared/design.schema.json', import.meta.url), 'utf8'));
    expect(items).toEqual(shared);
  });
});

describe('glass_options', () => {
  it('lists the choices, saved presets and the guide as text', async () => {
    const { call, cfg } = await setup();
    await call('glass_preset_save', { name: 'Mine', design: {} });
    const r = await call('glass_options');
    const text = texts(r).join('\n');
    for (const piece of ['hero', 'cove', 'lumen', 'orb', 'Starter one', 'Mine', 'glass.slatWidth', cfg.presetDir]) expect(text).toContain(piece);
    expect(images(r)).toHaveLength(0);
  });
});

describe('glass_render', () => {
  it('writes each file, returns a preview each, and carries on past a design that fails', async () => {
    const { call, cfg } = await setup();
    const r = await call('glass_render', { designs: [{ name: 'one' }, { start: { preset: 'X' } }, { name: 'three' }] });
    const t = texts(r);
    expect(t).toHaveLength(3);
    expect(t[0]).toContain(join(cfg.outputDir, 'one.png'));
    expect(t[0]).toContain('1920 × 1080');
    expect(t[0]).toContain('https://site.test/#d=1.one');
    expect(t[0]).toContain('glass.ior 999');
    expect(t[1]).toMatch(/^Design 2 failed: No preset named "X"\./);
    expect(t[2]).toContain(join(cfg.outputDir, 'three.png'));
    expect(images(r)).toEqual([
      { type: 'image', data: PREVIEW, mimeType: 'image/jpeg' },
      { type: 'image', data: PREVIEW, mimeType: 'image/jpeg' },
    ]);
    expect(r.isError).not.toBe(true);
    expect((await readdir(cfg.outputDir)).sort()).toEqual(['one.png', 'three.png']);
    expect(await readFile(join(cfg.outputDir, 'one.png'), 'utf8')).toContain('full-size image bytes');
  });

  it('puts each preview right after its own text', async () => {
    const { call } = await setup();
    const r = await call('glass_render', { designs: [{ name: 'one' }, { name: 'two' }] });
    expect(r.content.map((b) => b.type)).toEqual(['text', 'image', 'text', 'image']);
  });

  it('never returns the full-size file', async () => {
    const { call } = await setup();
    const r = await call('glass_render', { designs: [{ name: 'one' }] });
    expect(JSON.stringify(r)).not.toContain(FULL);
  });

  it('is an error only when every design failed', async () => {
    const { call } = await setup();
    const r = await call('glass_render', { designs: [{ start: { preset: 'X' } }, { start: { preset: 'X' } }] });
    expect(r.isError).toBe(true);
    expect(texts(r)).toHaveLength(2);
  });

  it('refuses more than six designs without rendering any', async () => {
    const { call, calls } = await setup();
    const r = await call('glass_render', { designs: Array.from({ length: 7 }, (_, i) => ({ name: `d${i}` })) });
    expect(r.isError).toBe(true);
    expect(calls).toHaveLength(0);
  });

  it('writes to the folder the call names, and skips the preview when asked', async () => {
    const { call, cfg, calls } = await setup();
    const dir = join(cfg.outputDir, '..', 'elsewhere');
    await call('glass_render', { designs: [{ name: 'one' }], outputDir: dir, preview: 'none', fileType: 'jpeg' });
    expect(await readdir(dir)).toEqual(['one.png']);
    expect(calls[0].args[2]).toEqual({ siteUrl: 'https://site.test/', fileType: 'jpeg', preview: 'none' });
    expect((await call('glass_render', { designs: [{ name: 'one' }], outputDir: 'relative' })).isError).toBe(true);
  });

  it('never overwrites an earlier render', async () => {
    const { call, cfg } = await setup();
    await call('glass_render', { designs: [{ name: 'same' }, { name: 'same' }] });
    expect((await readdir(cfg.outputDir)).sort()).toEqual(['same-2.png', 'same.png']);
  });

  it('ends with the stale-build note when there is one', async () => {
    const { call } = await setup({}, 'The built app is older than the source.');
    const t = texts(await call('glass_render', { designs: [{ name: 'one' }] }));
    expect(t[t.length - 1]).toBe('The built app is older than the source.');
  });

  it('hands saved presets to the page', async () => {
    const { call, calls } = await setup();
    await call('glass_preset_save', { name: 'Mine', design: {} });
    calls.length = 0;
    await call('glass_render', { designs: [{ start: { preset: 'Mine' } }] });
    expect(Object.keys(calls[0].args[1] as object)).toEqual(['Mine']);
  });
});

describe('glass_render_video', () => {
  it('writes the video and reports it with one preview', async () => {
    const { call, cfg } = await setup();
    const r = await call('glass_render_video', { design: { name: 'loop' } });
    const text = texts(r).join('\n');
    for (const piece of [join(cfg.outputDir, 'loop.mp4'), '1920 × 1080', '8 s', '240 frames', 'Saved at web quality.', 'https://site.test/#d=1.v']) expect(text).toContain(piece);
    expect(images(r)).toHaveLength(1);
    expect(await readFile(join(cfg.outputDir, 'loop.mp4'), 'utf8')).toBe('video bytes');
    expect(JSON.stringify(r)).not.toContain(VIDEO);
  });

  it('reports a failure as an error with the message only', async () => {
    const { call } = await setup();
    const r = await call('glass_render_video', { design: { start: { preset: 'X' } } });
    expect(r.isError).toBe(true);
    expect(texts(r)).toEqual(['No preset named "X".']);
  });
});

describe('glass_link', () => {
  it('makes a link from a design and reads a design from a link', async () => {
    const { call } = await setup();
    expect(texts(await call('glass_link', { design: { name: 'abc' } }))[0]).toContain('https://site.test/#d=1.abc');
    expect(JSON.parse(texts(await call('glass_link', { link: 'https://site.test/#d=1.x' }))[0])).toEqual({ name: 'From link', glass: { slatWidth: 5 } });
  });

  it('needs exactly one of design and link', async () => {
    const { call } = await setup();
    expect((await call('glass_link', {})).isError).toBe(true);
    expect((await call('glass_link', { design: {}, link: 'x' })).isError).toBe(true);
  });
});

describe('glass_presets', () => {
  it('the reading tool no longer saves', async () => {
    const { call } = await setup();
    const tried = await call('glass_presets', { action: 'save', name: 'Sneaky', design: {} }).catch(() => ({ isError: true }));
    expect(tried.isError).toBe(true);
    expect(texts(await call('glass_presets', { action: 'list' })).join('\n')).not.toContain('Sneaky');
  });

  it('saves under the given name, lists it, and gets it back', async () => {
    const { call, cfg } = await setup();
    const saved = texts(await call('glass_preset_save', { name: 'Blog Cover', design: { name: 'ignored' } })).join('\n');
    expect(saved).toContain(join(cfg.presetDir, 'blog-cover.json'));
    expect(JSON.parse(await readFile(join(cfg.presetDir, 'blog-cover.json'), 'utf8')).name).toBe('Blog Cover');
    expect(texts(await call('glass_presets', { action: 'list' })).join('\n')).toContain('Blog Cover');
    expect(texts(await call('glass_presets', { action: 'get', name: 'Blog Cover' }))[0]).toContain('"slatWidth"');
  });

  it('replaces a preset only when told to', async () => {
    const { call } = await setup();
    await call('glass_preset_save', { name: 'A', design: {} });
    const again = await call('glass_preset_save', { name: 'A', design: {} });
    expect(again.isError).toBe(true);
    expect(texts(again)[0]).toBe('A preset named "A" already exists. Pass overwrite to replace it.');
    expect((await call('glass_preset_save', { name: 'A', design: {}, overwrite: true })).isError).not.toBe(true);
  });

  it('says what is missing', async () => {
    const { call } = await setup();
    expect((await call('glass_preset_save', { design: {} })).isError).toBe(true);
    expect((await call('glass_preset_save', { name: 'A' })).isError).toBe(true);
    expect((await call('glass_presets', { action: 'get' })).isError).toBe(true);
  });
});
