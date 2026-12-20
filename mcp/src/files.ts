import { access, mkdir, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';

const ALLOWED = /\.(png|jpg|webp|mp4)$/;

/** Split "name.ext" so a counter can go before the extension. */
function parts(name: string): { stem: string; ext: string } {
  const dot = name.lastIndexOf('.');
  return { stem: name.slice(0, dot), ext: name.slice(dot) };
}

const numbered = (name: string, n: number): string => (n === 1 ? name : `${parts(name).stem}-${n}${parts(name).ext}`);

/** The file name with any folder part and unusual characters removed. Only image and video names pass. */
function safeName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  const clean = base.replace(/[^A-Za-z0-9._ -]+/g, '-').replace(/^[.\s-]+/, '');
  if (!ALLOWED.test(clean) || parts(clean).stem === '') throw new Error(`Cannot write a file named "${name}".`);
  return clean;
}

/** `name` if it is free in `dir`, else the first free of name-2, name-3, … */
export async function freeName(dir: string, name: string): Promise<string> {
  for (let n = 1; ; n++) {
    const candidate = numbered(name, n);
    try {
      await access(join(dir, candidate));
    } catch {
      return candidate;
    }
  }
}

/** Write a rendered file into `dir`. An existing file is never replaced: the name gets a counter instead. */
export async function writeOutput(dir: string, name: string, base64: string): Promise<{ path: string; bytes: number }> {
  if (!isAbsolute(dir)) throw new Error('The output folder must be an absolute path.');
  const clean = safeName(name);
  await mkdir(dir, { recursive: true });
  const data = Buffer.from(base64, 'base64');
  for (let n = 1; ; n++) {
    const path = join(dir, numbered(clean, n));
    try {
      // 'wx' fails if the file exists, so two writes can never land on one name.
      await writeFile(path, data, { flag: 'wx' });
      return { path, bytes: data.length };
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
  }
}
