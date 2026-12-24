import { normalizeState } from '../../src/state';
import type { Kv } from './env.ts';

/**
 * The cloud preset library: named designs kept in KV, shared by the MCP
 * tools and the studio's "Cloud library" panel. A preset's key comes from
 * its name, so two names that differ only in case or punctuation are the
 * same preset. What is stored is always a normalized design.
 */

export const MAX_PRESETS = 200;
const MAX_JSON_CHARS = 200_000;
const MAX_SLUG_CHARS = 80;
const PREFIX = 'preset:';
const NO_NAME = 'Give the preset a name with at least one letter or number.';

export function slugName(name: string): string {
  const slug = (typeof name === 'string' ? name : '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, MAX_SLUG_CHARS)
    .replace(/^-+|-+$/g, '');
  if (!slug) throw new Error(NO_NAME);
  return slug;
}

/** A stored design, or null when the entry is missing or cannot be read. */
function parsePreset(raw: string | null): { name: string } | null {
  if (!raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    return typeof (value as { name?: unknown }).name === 'string' ? (value as { name: string }) : null;
  } catch {
    return null;
  }
}

export async function loadPresets(kv: Kv): Promise<Record<string, unknown>> {
  const { keys } = await kv.list({ prefix: PREFIX });
  const entries = await Promise.all(keys.map(async (k) => parsePreset(await kv.get(k.name))));
  const presets: Record<string, unknown> = {};
  for (const preset of entries) if (preset) presets[preset.name] = preset;
  return presets;
}

export async function getPreset(kv: Kv, name: string): Promise<unknown | null> {
  let slug: string;
  try {
    slug = slugName(name);
  } catch {
    return null;
  }
  return parsePreset(await kv.get(PREFIX + slug));
}

export async function savePreset(kv: Kv, state: { name: string }, overwrite: boolean): Promise<void> {
  const slug = slugName(state.name);
  const design = { ...normalizeState(state), name: state.name.trim() };
  const json = JSON.stringify(design);
  if (json.length > MAX_JSON_CHARS) throw new Error('This design is too large to save.');
  const key = PREFIX + slug;
  const existing = await kv.get(key);
  if (existing !== null) {
    if (!overwrite) throw new Error(`A preset named "${parsePreset(existing)?.name ?? slug}" already exists. Pass overwrite to replace it.`);
  } else {
    const { keys } = await kv.list({ prefix: PREFIX });
    if (keys.length >= MAX_PRESETS) throw new Error(`The cloud library is full (${MAX_PRESETS} presets). Delete one first.`);
  }
  await kv.put(key, json);
}

export async function deletePreset(kv: Kv, name: string): Promise<boolean> {
  let slug: string;
  try {
    slug = slugName(name);
  } catch {
    return false;
  }
  const key = PREFIX + slug;
  if ((await kv.get(key)) === null) return false;
  await kv.delete(key);
  return true;
}
