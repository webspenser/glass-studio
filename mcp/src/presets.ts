import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * The preset folder. Each file holds one design as JSON, exactly what the
 * site's "Export current as JSON" writes, so files move freely between the
 * folder and the site. Contents are not trusted here: the app normalises
 * every design before using it.
 */

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** A file name for a preset name. It cannot contain a path. */
export function slugName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  if (!slug) throw new Error('A preset needs a name.');
  return slug;
}

/** Every preset in the folder by name, and the files that could not be read. */
export async function listPresets(dir: string): Promise<{ presets: Record<string, unknown>; skipped: string[] }> {
  const presets: Record<string, unknown> = {};
  const skipped: string[] = [];
  let files: string[];
  try {
    files = (await readdir(dir)).filter((f) => f.toLowerCase().endsWith('.json')).sort();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { presets, skipped };
    throw e;
  }
  for (const file of files) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readFile(join(dir, file), 'utf8'));
    } catch {
      skipped.push(file);
      continue;
    }
    const stem = file.slice(0, -'.json'.length);
    // One design, or a list of them (the site's "Export all saved as JSON").
    const designs = Array.isArray(parsed) ? parsed.filter(isObject) : isObject(parsed) ? [parsed] : [];
    if (!designs.length) skipped.push(file);
    for (const design of designs) {
      const name = typeof design.name === 'string' && design.name.trim() ? design.name : stem;
      presets[name] = design;
    }
  }
  return { presets, skipped };
}

/** Save a design as `<name>.json`. An existing preset is replaced only when `overwrite` is set. */
export async function savePreset(dir: string, state: { name: string } & Record<string, unknown>, overwrite: boolean): Promise<string> {
  const path = join(dir, slugName(state.name) + '.json');
  await mkdir(dir, { recursive: true });
  try {
    await writeFile(path, JSON.stringify(state, null, 2), { flag: overwrite ? 'w' : 'wx' });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'EEXIST') {
      throw new Error(`A preset named "${state.name}" already exists. Pass overwrite to replace it.`);
    }
    throw e;
  }
  return path;
}
