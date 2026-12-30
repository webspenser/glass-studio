import { readFile } from 'node:fs/promises';
import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import { McpServer } from '@modelcontextprotocol/server';
import { describe, expect, it } from 'vitest';
import { RenderStopped } from './renderer.ts';
import type { Rendered } from './renderer.ts';
import { loadPresets, savePreset } from './presets.ts';
import { fakeBucket, fakeLibrary, fakeRendered, fakeRenderer } from './testing.ts';
import { registerHostedTools } from './tools.ts';

type Block = { type: string; text?: string; data?: string; mimeType?: string };
type Result = { content: Block[]; isError?: boolean };
type Spend = (n: number) => Promise<{ ok: true } | { ok: false; message: string }>;

const ORIGIN = 'https://example.test';
const TIMEOUT = 'This design took longer than 120 seconds to render in the cloud. Try a smaller size or a lower supersample.';

async function setup(over: { script?: (req: unknown, n: number) => Rendered | Error; spend?: Spend } = {}) {
  const renderer = fakeRenderer(over.script);
  const bucket = fakeBucket();
  const spent: number[] = [];
  const spend: Spend =
    over.spend ??
    (async (n) => {
      spent.push(n);
      return { ok: true };
    });
  const server = new McpServer({ name: 'glass-studio', version: 'test' });
  const kv = fakeLibrary();
  registerHostedTools(server, { origin: ORIGIN, renderer, bucket, saved: () => loadPresets(kv), savePreset: (state, overwrite) => savePreset(kv, state, overwrite), spend });
  const client = new Client({ name: 'test', version: '1' });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(b);
  await client.connect(a);
  const call = async (name: string, args: Record<string, unknown> = {}) => (await client.callTool({ name, arguments: args })) as unknown as Result;
  return { renderer, bucket, client, call, spent, kv };
}

const texts = (r: Result) => r.content.filter((b) => b.type === 'text').map((b) => b.text!);
const images = (r: Result) => r.content.filter((b) => b.type === 'image');

describe('the hosted tools', () => {
  it('the tool list now has presets', async () => {
    const { client } = await setup();
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(['glass_link', 'glass_options', 'glass_preset_save', 'glass_presets', 'glass_render']);
  });

  it('each tool says whether it only reads and whether a repeat is safe', async () => {
    const { client } = await setup();
    const { tools } = await client.listTools();
    const hints = Object.fromEntries(tools.map((t) => [t.name, t.annotations]));
    const reads = { readOnlyHint: true, openWorldHint: false };
    expect(hints.glass_options).toEqual(reads);
    expect(hints.glass_link).toEqual(reads);
    // A render makes new files every time and counts against the daily limit.
    expect(hints.glass_render).toEqual({ readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false });
    // Saving with overwrite replaces a preset; saving the same thing twice changes nothing more.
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

  it('glass_render takes no output folder', async () => {
    const { client } = await setup();
    const { tools } = await client.listTools();
    const render = tools.find((t) => t.name === 'glass_render')!;
    expect(Object.keys((render.inputSchema as unknown as { properties: object }).properties).sort()).toEqual(['designs', 'fileType', 'preview']);
    expect(render.description).toContain('one to three designs');
    expect(render.description).toContain('stored for 30 days');
  });
});

describe('glass_options', () => {
  it('answers without opening a browser', async () => {
    const { call, renderer } = await setup();
    const r = await call('glass_options');
    expect(r.isError).toBeFalsy();
    const body = texts(r).join('\n');
    expect(renderer.opened).toBe(0);
    for (const id of ['post', 'banner', 'hero', 'cover', 'story', 'og']) expect(body).toContain(`${id} (`);
    expect(body.split('\n').find((l) => l.startsWith('Starter presets: '))!.split('; ')).toHaveLength(8);
    expect(body).toContain('Saved presets (cloud library): none yet');
    expect(body).toContain('Images are returned as download links, kept for 30 days.');
    expect(body).toContain('glass.slatWidth');
  });
});

describe('glass_link', () => {
  it('gives a link without opening a browser', async () => {
    const { call, renderer } = await setup();
    const r = await call('glass_link', { design: { format: 'og', name: 'Linked' } });
    expect(r.isError).toBeFalsy();
    expect(texts(r)[0]).toMatch(/^Open on the site: https:\/\/example\.test\/#d=1\./);
    expect(renderer.opened).toBe(0);
  });

  it('reads a link back to the same design', async () => {
    const { call } = await setup();
    const made = await call('glass_link', { design: { format: 'og', name: 'Round trip', changes: { glass: { slatWidth: 33 } } } });
    const link = texts(made)[0].split('\n')[0].replace('Open on the site: ', '');
    const read = JSON.parse(texts(await call('glass_link', { link }))[0]);
    expect(read.name).toBe('Round trip');
    expect(read.glass.slatWidth).toBe(33);
    // Starting from the link gives the same design again (shape ids are made fresh each time).
    const again = await call('glass_link', { design: { start: { link } } });
    const reread = JSON.parse(texts(await call('glass_link', { link: texts(again)[0].split('\n')[0].replace('Open on the site: ', '') }))[0]);
    const noIds = (d: { shapes: { id?: string }[] }) => ({ ...d, shapes: d.shapes.map(({ id: _id, ...rest }) => rest) });
    expect(noIds(reread)).toEqual(noIds(read));
  });

  it('wants exactly one of design or link', async () => {
    const { call } = await setup();
    const r = await call('glass_link', {});
    expect(r.isError).toBe(true);
    expect(texts(r)[0]).toBe('Give exactly one of "design" or "link".');
  });
});

describe('glass_render', () => {
  it('returns a download link, the site link and a preview per design', async () => {
    const { call, renderer, bucket, spent } = await setup();
    const r = await call('glass_render', { designs: [{ name: 'One' }, { name: 'Two' }] });
    expect(r.isError).toBeFalsy();
    const t = texts(r);
    expect(t).toHaveLength(2);
    expect(t[0]).toMatch(/^Design 1: https:\/\/example\.test\/files\/[A-Za-z0-9_-]{22}\/One\.png\n1200 × 630, 1 kB\nOpen on the site: /);
    expect(t[1]).toContain('Design 2: https://example.test/files/');
    expect(images(r)).toHaveLength(2);
    expect(images(r)[0]).toMatchObject({ mimeType: 'image/jpeg', data: btoa('preview') });
    expect(bucket.keys()).toHaveLength(2);
    expect(renderer.opened).toBe(1);
    expect(renderer.closed).toBe(1);
    expect(spent).toEqual([2]);
  });

  it('stores the file byte for byte', async () => {
    const { call, bucket } = await setup();
    await call('glass_render', { designs: [{ name: 'One' }] });
    const object = await bucket.get(bucket.keys()[0]);
    expect(await new Response(object!.body).text()).toBe('full One');
  });

  it('more than three designs is refused', async () => {
    const { call, renderer } = await setup();
    const r = await call('glass_render', { designs: [{}, {}, {}, {}] });
    expect(r.isError).toBe(true);
    expect(renderer.opened).toBe(0);
  });

  it('a browser that fails partway still returns what finished', async () => {
    const { call, renderer, bucket } = await setup({ script: (req, n) => (n === 2 ? new RenderStopped(TIMEOUT) : fakeRendered(req)) });
    const r = await call('glass_render', { designs: [{ name: 'One' }, { name: 'Two' }, { name: 'Three' }] });
    expect(r.isError).toBeFalsy();
    const t = texts(r);
    expect(t[0]).toContain('Design 1: https://example.test/files/');
    expect(t[1]).toBe(`Design 2 failed: ${TIMEOUT}`);
    expect(t[2]).toBe('Design 3 failed: not rendered, because the cloud browser stopped at design 2.');
    expect(renderer.closed).toBe(1);
    expect(bucket.keys()).toHaveLength(1);
  });

  it('is an error when every design fails', async () => {
    const { call, renderer } = await setup({ script: () => new RenderStopped(TIMEOUT) });
    const r = await call('glass_render', { designs: [{}, {}, {}] });
    expect(r.isError).toBe(true);
    expect(renderer.closed).toBe(1);
  });

  it('one design that the page refuses does not stop the next', async () => {
    const { call } = await setup({ script: (req, n) => (n === 1 ? new Error('The page said no.') : fakeRendered(req)) });
    const r = await call('glass_render', { designs: [{ name: 'One' }, { name: 'Two' }] });
    expect(texts(r)[0]).toBe('Design 1 failed: The page said no.');
    expect(texts(r)[1]).toContain('Design 2: https://example.test/files/');
  });

  it('a design that cannot be resolved fails before a browser opens', async () => {
    const { call, renderer, bucket } = await setup();
    const r = await call('glass_render', { designs: [{ start: { preset: 'No such preset' } }] });
    expect(r.isError).toBe(true);
    expect(texts(r)[0]).toMatch(/^Design 1 failed: /);
    expect(renderer.opened).toBe(0);
    expect(bucket.keys()).toHaveLength(0);
  });

  it('nothing is stored for a failed design', async () => {
    const { call, bucket } = await setup({ script: () => new Error('no') });
    await call('glass_render', { designs: [{}, {}] });
    expect(bucket.keys()).toHaveLength(0);
  });

  it('a renderer that cannot open fails every design with its reason', async () => {
    const { call } = await setup();
    const r = await call('glass_render', { designs: [{}, {}] });
    expect(r.isError).toBeFalsy();
    const broken = await setup();
    broken.renderer.open = async () => {
      throw new RenderStopped('Cloud rendering is unavailable right now.');
    };
    const failed = await broken.call('glass_render', { designs: [{}, {}] });
    expect(failed.isError).toBe(true);
    expect(texts(failed)).toEqual(['Design 1 failed: Cloud rendering is unavailable right now.', 'Design 2 failed: not rendered, because the cloud browser stopped at design 1.']);
  });

  it('spend refusing stops the call before a browser opens', async () => {
    const { call, renderer } = await setup({ spend: async () => ({ ok: false, message: 'x' }) });
    const r = await call('glass_render', { designs: [{}] });
    expect(r.isError).toBe(true);
    expect(texts(r)).toEqual(['x']);
    expect(renderer.opened).toBe(0);
  });

  it('preview none returns no image blocks', async () => {
    const { call } = await setup();
    const r = await call('glass_render', { designs: [{}], preview: 'none' });
    expect(images(r)).toHaveLength(0);
  });
});

describe('glass_presets', () => {
  it('the reading tool no longer saves', async () => {
    const { call } = await setup();
    const tried = await call('glass_presets', { action: 'save', name: 'Sneaky', design: {} }).catch(() => ({ isError: true }));
    expect(tried.isError).toBe(true);
    expect(texts(await call('glass_presets', { action: 'list' })).join('\n')).not.toContain('Sneaky');
  });

  it('save then get returns the same design', async () => {
    const { call } = await setup();
    const saved = await call('glass_preset_save', { name: 'Blog Cover', design: { name: 'ignored', format: 'og', changes: { glass: { slatWidth: 41 } } } });
    expect(saved.isError).toBeFalsy();
    expect(texts(saved)[0]).toMatch(/^Saved preset "Blog Cover" to the cloud library\.\nOpen on the site: https:\/\/example\.test\/#d=1\./);
    expect(texts(await call('glass_presets', { action: 'list' }))[0]).toBe('Cloud library\nSaved presets: Blog Cover');
    const got = JSON.parse(texts(await call('glass_presets', { action: 'get', name: 'Blog Cover' }))[0]);
    expect(got.name).toBe('Blog Cover');
    expect(got.glass.slatWidth).toBe(41);
    expect(got.crop.target).toBe('og');
  });

  it('an empty library says so', async () => {
    const { call } = await setup();
    expect(texts(await call('glass_presets', { action: 'list' }))[0]).toBe('Cloud library\nNo saved presets yet.');
  });

  it('save without overwrite onto an existing name fails with the reason', async () => {
    const { call } = await setup();
    await call('glass_preset_save', { name: 'A', design: {} });
    const again = await call('glass_preset_save', { name: 'A', design: {} });
    expect(again.isError).toBe(true);
    expect(texts(again)[0]).toBe('A preset named "A" already exists. Pass overwrite to replace it.');
    expect((await call('glass_preset_save', { name: 'A', design: {}, overwrite: true })).isError).toBeFalsy();
  });

  it('get and save need a name, save needs a design, and none of it opens a browser', async () => {
    const { call, renderer } = await setup();
    expect(texts(await call('glass_presets', { action: 'get' }))[0]).toBe('Give the preset "name".');
    expect(texts(await call('glass_preset_save', { name: 'A' }))[0]).toBe('Give the "design" to save.');
    expect((await call('glass_presets', { action: 'get', name: 'Nothing' })).isError).toBe(true);
    expect(renderer.opened).toBe(0);
  });

  it('a design can start from a cloud preset', async () => {
    const { call } = await setup();
    await call('glass_preset_save', { name: 'Mine', design: { changes: { glass: { slatWidth: 27 } } } });
    const linked = await call('glass_link', { design: { start: { preset: 'Mine' } } });
    const link = texts(linked)[0].split('\n')[0].replace('Open on the site: ', '');
    expect(JSON.parse(texts(await call('glass_link', { link }))[0]).glass.slatWidth).toBe(27);
    const rendered = await call('glass_render', { designs: [{ start: { preset: 'Mine' } }] });
    expect(rendered.isError).toBeFalsy();
  });

  it('glass_options lists cloud presets as saved', async () => {
    const { call } = await setup();
    await call('glass_preset_save', { name: 'Mine', design: {} });
    expect(texts(await call('glass_options'))[0]).toContain('Saved presets (cloud library): Mine');
  });
});
