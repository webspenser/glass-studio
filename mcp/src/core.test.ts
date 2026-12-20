import { mkdtemp, readFile, readdir, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { freeName, writeOutput } from './files.ts';
import { config } from './paths.ts';
import { listPresets, savePreset, slugName } from './presets.ts';
import { serveDist } from './static.ts';

const temp = () => mkdtemp(join(tmpdir(), 'glass-mcp-'));
const PNG = Buffer.from('fake image').toString('base64');

describe('config', () => {
  it('has the documented defaults', () => {
    const c = config({});
    expect(c.outputDir).toBe(join(homedir(), 'Pictures', 'Glass Studio'));
    expect(c.presetDir).toBe(join(homedir(), 'Documents', 'Glass Studio', 'presets'));
    expect(c.siteUrl).toBe('https://glass-studio.webspenser.workers.dev/');
    expect(c.distDir.endsWith(join('glass-studio', 'dist'))).toBe(true);
    expect(c.srcDir.endsWith(join('glass-studio', 'src'))).toBe(true);
  });

  it('takes folders and the site address from the environment', () => {
    const c = config({ GLASS_STUDIO_OUTPUT_DIR: '~/out', GLASS_STUDIO_PRESET_DIR: '/tmp/p', GLASS_STUDIO_SITE_URL: 'http://localhost:5173' });
    expect(c.outputDir).toBe(join(homedir(), 'out'));
    expect(c.presetDir).toBe('/tmp/p');
    expect(c.siteUrl).toBe('http://localhost:5173/');
  });
});

describe('writeOutput', () => {
  it('never overwrites: a taken name gets a counter', async () => {
    const dir = await temp();
    const a = await writeOutput(dir, 'a.png', PNG);
    const b = await writeOutput(dir, 'a.png', PNG);
    const c = await writeOutput(dir, 'a.png', PNG);
    expect([a.path, b.path, c.path]).toEqual([join(dir, 'a.png'), join(dir, 'a-2.png'), join(dir, 'a-3.png')]);
    expect((await readdir(dir)).sort()).toEqual(['a-2.png', 'a-3.png', 'a.png']);
    expect(a.bytes).toBe(10);
    expect(await readFile(a.path, 'utf8')).toBe('fake image');
  });

  it('creates the folder', async () => {
    const dir = join(await temp(), 'new', 'deeper');
    expect((await writeOutput(dir, 'a.mp4', PNG)).path).toBe(join(dir, 'a.mp4'));
  });

  it('needs an absolute folder', async () => {
    await expect(writeOutput('rel/out', 'a.png', PNG)).rejects.toThrow('The output folder must be an absolute path.');
  });

  it('keeps a name with a path in it inside the folder', async () => {
    const dir = await temp();
    expect((await writeOutput(dir, '../../evil.png', PNG)).path).toBe(join(dir, 'evil.png'));
    expect((await writeOutput(dir, 'a/b\\c.png', PNG)).path).toBe(join(dir, 'c.png'));
  });

  it('writes only image and video files', async () => {
    const dir = await temp();
    await expect(writeOutput(dir, 'x.sh', PNG)).rejects.toThrow();
    await expect(writeOutput(dir, 'noext', PNG)).rejects.toThrow();
    await expect(writeOutput(dir, '.png', PNG)).rejects.toThrow();
  });

  it('finds a free name', async () => {
    const dir = await temp();
    await writeFile(join(dir, 'x.jpg'), '');
    expect(await freeName(dir, 'x.jpg')).toBe('x-2.jpg');
    expect(await freeName(dir, 'y.jpg')).toBe('y.jpg');
  });
});

describe('preset folder', () => {
  it('turns a name into a safe file name', () => {
    expect(slugName('Blog Cover!')).toBe('blog-cover');
    expect(() => slugName('../..')).toThrow('A preset needs a name.');
    expect(() => slugName('   ')).toThrow('A preset needs a name.');
    expect(slugName('../../etc/passwd')).toBe('etc-passwd');
  });

  it('saves a preset as the JSON the site exports, and lists it by name', async () => {
    const dir = join(await temp(), 'presets');
    const path = await savePreset(dir, { name: 'Blog Cover', glass: { slatWidth: 20 } }, false);
    expect(path).toBe(join(dir, 'blog-cover.json'));
    expect(JSON.parse(await readFile(path, 'utf8'))).toEqual({ name: 'Blog Cover', glass: { slatWidth: 20 } });
    const { presets, skipped } = await listPresets(dir);
    expect(Object.keys(presets)).toEqual(['Blog Cover']);
    expect(skipped).toEqual([]);
  });

  it('replaces a preset only when told to', async () => {
    const dir = await temp();
    await savePreset(dir, { name: 'A', v: 1 }, false);
    await expect(savePreset(dir, { name: 'A', v: 2 }, false)).rejects.toThrow('A preset named "A" already exists. Pass overwrite to replace it.');
    await savePreset(dir, { name: 'A', v: 2 }, true);
    expect((await listPresets(dir)).presets.A).toEqual({ name: 'A', v: 2 });
  });

  it('reads a file of several presets, a nameless one, and skips what it cannot read', async () => {
    const dir = await temp();
    await writeFile(join(dir, 'all.json'), JSON.stringify([{ name: 'One' }, { name: 'Two' }, 5]));
    await writeFile(join(dir, 'plain.json'), JSON.stringify({ glass: {} }));
    await writeFile(join(dir, 'bad.json'), '{bad');
    await writeFile(join(dir, 'notes.txt'), 'ignore me');
    const { presets, skipped } = await listPresets(dir);
    expect(Object.keys(presets).sort()).toEqual(['One', 'Two', 'plain']);
    expect(skipped).toEqual(['bad.json']);
  });

  it('treats a missing folder as empty', async () => {
    expect(await listPresets(join(await temp(), 'nope'))).toEqual({ presets: {}, skipped: [] });
  });
});

describe('serveDist', () => {
  it('serves files from the folder on this machine only, and nothing outside it', async () => {
    const root = await temp();
    const dist = join(root, 'dist');
    await savePreset(dist, { name: 'index' }, false); // any file will do: dist/index.json
    await writeFile(join(dist, 'page.html'), '<p>hi</p>');
    await writeFile(join(root, 'secret.txt'), 'secret');
    const server = await serveDist(dist);
    try {
      expect(new URL(server.url).hostname).toBe('127.0.0.1');
      const ok = await fetch(server.url + 'page.html');
      expect(ok.status).toBe(200);
      expect(ok.headers.get('content-type')).toContain('text/html');
      expect(await ok.text()).toBe('<p>hi</p>');
      expect((await fetch(server.url + 'missing.html')).status).toBe(404);
      expect((await fetch(server.url + '%2e%2e/secret.txt')).status).toBe(404);
      expect((await fetch(server.url + '..%2fsecret.txt')).status).toBe(404);
      expect((await fetch(server.url + 'page.html', { method: 'POST' })).status).toBe(405);
    } finally {
      await server.close();
    }
  });
});
