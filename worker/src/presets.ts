import { normalizeState } from '../../src/state';

/**
 * The cloud preset library: named designs shared by the MCP tools and the
 * studio's "Cloud library" panel. A preset's key comes from its name, so two
 * names that differ only in case or punctuation are the same preset. What is
 * stored is always a normalized design.
 *
 * The library is one Durable Object. A preset saved a moment ago is there
 * for the very next list, read or render, which a key-value store's listing
 * does not promise; and two saves at the same moment cannot both win.
 */

export const MAX_PRESETS = 200;
const MAX_JSON_CHARS = 200_000;
const MAX_SLUG_CHARS = 80;
const UNREACHABLE = 'The cloud library could not be reached. Try again shortly.';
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
function parsePreset(raw: unknown): { name: string } | null {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    return typeof (value as { name?: unknown }).name === 'string' ? (value as { name: string }) : null;
  } catch {
    return null;
  }
}

/** The part of a Durable Object's storage the library uses. One entry per preset: key is the slug, value the design as JSON. */
export interface LibraryStorage {
  get(key: string): Promise<unknown>;
  put(key: string, value: unknown): Promise<void>;
  delete(key: string): Promise<unknown>;
  list(): Promise<Map<string, unknown>>;
}

/** The part of a Durable Object namespace binding the Worker uses. */
export interface LibraryNamespace {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(url: string, init: { method: string; body: string }): Promise<Response> };
}

type Ask =
  | { op: 'all' }
  | { op: 'get'; slug: string }
  | { op: 'save'; slug: string; name: string; json: string; overwrite: boolean }
  | { op: 'delete'; slug: string };

type Answer = { all?: string[]; json?: string | null; ok?: true; exists?: string; full?: true; deleted?: boolean };

/** The whole library. Trusts what it is given: names and designs are checked before they get here. */
export class PresetLibrary {
  private readonly storage: LibraryStorage;
  private loading: Promise<void> | null = null;
  /** Every slug in use, with the preset's name, or null when the entry cannot be read. */
  private names = new Map<string, string | null>();

  constructor(state: { storage: LibraryStorage }) {
    this.storage = state.storage;
  }

  private async load(): Promise<void> {
    const names = new Map<string, string | null>();
    for (const [slug, raw] of await this.storage.list()) names.set(slug, parsePreset(raw)?.name ?? null);
    this.names = names;
  }

  /** Forget what is in memory, so the next call reads the storage again. */
  private reset(): void {
    this.loading = null;
  }

  async fetch(request: Request): Promise<Response> {
    const ask = (await request.json()) as Ask;
    this.loading ??= this.load();
    try {
      await this.loading;
    } catch (e) {
      this.reset();
      throw e;
    }
    const answer = (a: Answer) => Response.json(a);

    if (ask.op === 'all') {
      const all = [...(await this.storage.list()).values()].filter((raw): raw is string => parsePreset(raw) !== null);
      return answer({ all });
    }
    if (ask.op === 'get') {
      const raw = await this.storage.get(ask.slug);
      return answer({ json: parsePreset(raw) ? (raw as string) : null });
    }
    if (ask.op === 'save') {
      // From here to the put there is no await: the check and the claim cannot interleave with another save's.
      if (this.names.has(ask.slug)) {
        if (!ask.overwrite) return answer({ exists: this.names.get(ask.slug) ?? ask.slug });
      } else if (this.names.size >= MAX_PRESETS) {
        return answer({ full: true });
      }
      this.names.set(ask.slug, ask.name);
      try {
        await this.storage.put(ask.slug, ask.json);
      } catch (e) {
        this.reset();
        throw e;
      }
      return answer({ ok: true });
    }
    if (!this.names.has(ask.slug)) return answer({ deleted: false });
    this.names.delete(ask.slug);
    try {
      await this.storage.delete(ask.slug);
    } catch (e) {
      this.reset();
      throw e;
    }
    return answer({ deleted: true });
  }
}

async function ask(library: LibraryNamespace, message: Ask): Promise<Answer> {
  try {
    const res = await library.get(library.idFromName('library')).fetch('https://library/', { method: 'POST', body: JSON.stringify(message) });
    if (!res.ok) throw new Error(`The library answered ${res.status}.`);
    return (await res.json()) as Answer;
  } catch (e) {
    console.error('The cloud library could not be reached:', e);
    throw new Error(UNREACHABLE);
  }
}

export async function loadPresets(library: LibraryNamespace): Promise<Record<string, unknown>> {
  const { all } = await ask(library, { op: 'all' });
  const presets: Record<string, unknown> = {};
  for (const raw of all ?? []) {
    const preset = parsePreset(raw);
    if (preset) presets[preset.name] = preset;
  }
  return presets;
}

export async function getPreset(library: LibraryNamespace, name: string): Promise<unknown | null> {
  let slug: string;
  try {
    slug = slugName(name);
  } catch {
    return null;
  }
  return parsePreset((await ask(library, { op: 'get', slug })).json);
}

export async function savePreset(library: LibraryNamespace, state: { name: string }, overwrite: boolean): Promise<void> {
  const slug = slugName(state.name);
  const name = state.name.trim();
  const json = JSON.stringify({ ...normalizeState(state), name });
  if (json.length > MAX_JSON_CHARS) throw new Error('This design is too large to save.');
  const answer = await ask(library, { op: 'save', slug, name, json, overwrite });
  if (answer.exists !== undefined) throw new Error(`A preset named "${answer.exists}" already exists. Pass overwrite to replace it.`);
  if (answer.full) throw new Error(`The cloud library is full (${MAX_PRESETS} presets). Delete one first.`);
  if (!answer.ok) throw new Error(UNREACHABLE);
}

export async function deletePreset(library: LibraryNamespace, name: string): Promise<boolean> {
  let slug: string;
  try {
    slug = slugName(name);
  } catch {
    return false;
  }
  return (await ask(library, { op: 'delete', slug })).deleted === true;
}
