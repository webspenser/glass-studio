import { applyFormat, applySize, enforceCropAspect } from '../format';
import { readDesignLink } from '../link';
import { GROUNDS, LIGHTS, SCENES, SceneId } from '../looks';
import { lookPreset, starterPresets } from '../presets';
import { FORMATS, Shape, StudioState, makeShape, normalizeState } from '../state';
import { NOT_OFFERED, SETTINGS, SHAPE_NOT_OFFERED, SHAPE_SETTINGS, SettingSpec, checkValue, rangeText } from './settings';

/**
 * A design request: how an agent asks for a design without writing all of
 * it. It names where to start, the output format, and only the settings to
 * change. resolveRequest turns it into a whole design.
 */

export type DesignStart =
  | { preset: string } // a saved preset first, then a starter, by exact name
  | { link: string }
  | { look: { ground: string; light: string; scene: string } }
  | { state: unknown };

export interface DesignRequest {
  /** Default: the first starter preset. */
  start?: DesignStart;
  /** A named format id, or a custom size in pixels. */
  format?: string | { width: number; height: number };
  /** Settings to change, nested like the design itself. `shapes` replaces the whole list. */
  changes?: Record<string, unknown>;
  name?: string;
}

export class RequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RequestError';
  }
}

/** Crop width, in scene units, of a design started from a look. */
const LOOK_CROP_WIDTH = 1200;
const SIZE_SETTINGS = ['crop.aspect', 'crop.customW', 'crop.customH', 'export.width'];

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const list = (ids: string[]) => ids.join(', ');

export async function resolveRequest(req: DesignRequest, saved: Record<string, unknown>): Promise<{ state: StudioState; notes: string[] }> {
  const notes: string[] = [];
  const format = readFormat(req.format);
  const { state, framed } = await startOf(req.start, format, saved);

  if (format && !framed) {
    if (typeof format === 'string') applyFormat(state, format);
    else applySize(state, format.w, format.h);
  }

  if (req.changes !== undefined) {
    if (!isObject(req.changes)) throw new RequestError('"changes" must be an object of settings.');
    const touched = applyChanges(state, req.changes, notes);
    const sized = touched.filter((p) => SIZE_SETTINGS.includes(p));
    if (sized.length && format) {
      throw new RequestError(`"${sized[0]}" is set by the format. Leave it out, or leave the format out and set the size yourself.`);
    }
    // A size set by hand is no longer the named format it started from.
    if (sized.length) state.crop.target = '';
  }

  if (req.name !== undefined) {
    if (typeof req.name !== 'string' || !req.name.trim()) throw new RequestError('"name" must be some text.');
    state.name = req.name.trim();
  }

  const out = normalizeState(state);
  enforceCropAspect(out.crop, 'center');
  return { state: out, notes };
}

type Format = string | { w: number; h: number } | undefined;

function readFormat(format: DesignRequest['format']): Format {
  if (format === undefined) return undefined;
  if (typeof format === 'string') {
    if (!FORMATS.some((f) => f.id === format)) throw new RequestError(`Unknown format "${format}". Formats: ${list(FORMATS.map((f) => f.id))}; or give { width, height }.`);
    return format;
  }
  const ok = (n: unknown) => typeof n === 'number' && Number.isInteger(n) && n >= 16 && n <= 8192;
  if (!isObject(format) || !ok(format.width) || !ok(format.height)) {
    throw new RequestError('A custom format needs a whole-number width and height between 16 and 8192.');
  }
  return { w: format.width as number, h: format.height as number };
}

async function startOf(start: DesignStart | undefined, format: Format, saved: Record<string, unknown>): Promise<{ state: StudioState; framed: boolean }> {
  const starters = starterPresets();
  if (start === undefined) return { state: normalizeState(starters[0]), framed: false };
  const keys = isObject(start) ? Object.keys(start) : [];
  if (keys.length !== 1 || !['preset', 'link', 'look', 'state'].includes(keys[0])) {
    throw new RequestError('"start" must have exactly one of: preset, link, look, state.');
  }
  const s = start as Record<string, unknown>;

  if ('preset' in s) {
    const name = s.preset;
    if (typeof name === 'string' && Object.prototype.hasOwnProperty.call(saved, name)) return { state: normalizeState(saved[name]), framed: false };
    const starter = starters.find((p) => p.name === name);
    if (starter) return { state: normalizeState(starter), framed: false };
    throw new RequestError(`No preset named "${String(name)}". Saved: ${list(Object.keys(saved)) || 'none'}; starters: ${list(starters.map((p) => p.name))}.`);
  }

  if ('link' in s) {
    if (typeof s.link !== 'string') throw new RequestError('"start.link" must be a Glass Studio link.');
    return { state: await readDesignLink(s.link), framed: false };
  }

  if ('look' in s) {
    const look = s.look;
    if (!isObject(look)) throw new RequestError('"start.look" needs ground, light and scene.');
    const pick = (what: string, value: unknown, table: Record<string, unknown>): string => {
      if (typeof value === 'string' && Object.prototype.hasOwnProperty.call(table, value)) return value;
      throw new RequestError(`Unknown ${what} "${String(value)}". Choices: ${list(Object.keys(table))}.`);
    };
    const ground = pick('ground', look.ground, GROUNDS);
    const light = pick('light', look.light, LIGHTS);
    const scene = pick('scene', look.scene, SCENES) as SceneId;
    return { state: normalizeState(lookPreset('Untitled', format ?? 'hero', LOOK_CROP_WIDTH, { ground, light, scene })), framed: true };
  }

  if (!isObject(s.state)) throw new RequestError('"start.state" must be a whole design object.');
  return { state: normalizeState(s.state), framed: false };
}

/** Apply the changes onto the design. Returns the paths that were set. */
function applyChanges(state: StudioState, changes: Record<string, unknown>, notes: string[]): string[] {
  const touched: string[] = [];
  const target = state as unknown as Record<string, Record<string, unknown>>;
  const groups = new Set(SETTINGS.map((s) => s.path.split('.')[0]));

  for (const [group, value] of Object.entries(changes)) {
    if (group === 'shapes') {
      state.shapes = readShapes(value, notes);
      touched.push('shapes');
      continue;
    }
    if (NOT_OFFERED.includes(group)) throw new RequestError(notOffered(group));
    if (!groups.has(group)) throw new RequestError(`Unknown setting "${group}". Groups: ${list([...groups])}, shapes.`);
    if (!isObject(value)) throw new RequestError(`"${group}" must be an object of settings.`);
    for (const [key, v] of Object.entries(value)) {
      const path = `${group}.${key}`;
      if (NOT_OFFERED.includes(path)) throw new RequestError(notOffered(path));
      const spec = SETTINGS.find((s) => s.path === path);
      if (!spec) throw new RequestError(`Unknown setting "${path}".`);
      target[group][key] = checked(spec, path, v, notes);
      touched.push(path);
    }
  }
  return touched;
}

function notOffered(path: string): string {
  if (path === 'name') return 'Set the design name with the request\'s "name", not in "changes".';
  if (path === 'crop.target') return 'Set the format with the request\'s "format", not in "changes".';
  return `"${path}" is set by the server and cannot be changed in a request.`;
}

function readShapes(value: unknown, notes: string[]): Shape[] {
  if (!Array.isArray(value)) throw new RequestError('"shapes" must be a list of shapes.');
  return value.map((raw, i) => {
    if (!isObject(raw)) throw new RequestError(`"shapes[${i}]" must be an object.`);
    const fields: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(raw)) {
      const path = `shapes[${i}].${key}`;
      if (SHAPE_NOT_OFFERED.includes(key)) throw new RequestError(`"${path}" is set by the server and cannot be changed in a request.`);
      const spec = SHAPE_SETTINGS.find((s) => s.path === key);
      if (!spec) throw new RequestError(`Unknown setting "${path}".`);
      fields[key] = checked(spec, path, v, notes);
    }
    return makeShape(fields as Partial<Shape>);
  });
}

function checked(spec: SettingSpec, path: string, value: unknown, notes: string[]): unknown {
  const result = checkValue(spec, value);
  if (!result.ok) throw new RequestError(`Setting "${path}" ${result.reason}.`);
  if (result.clamped) notes.push(`${path} ${String(value)} is outside ${rangeText(spec)}; used ${String(result.value)}.`);
  return result.value;
}
