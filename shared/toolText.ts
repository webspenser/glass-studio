/**
 * The wording of the Glass Studio tools, shared by the local server (mcp/)
 * and the hosted one (worker/) so an agent reads the same thing from both.
 * This file imports nothing, so either side can load it as it is.
 */

export const TEXT = {
  options: {
    title: 'Glass Studio: options',
    description:
      'Start here. Lists what a Glass Studio design can be built from: output formats, quick looks (ground, light, scene), starter and saved presets, and a guide to every setting a design request can change.',
  },
  render: {
    title: 'Glass Studio: render images',
    description:
      'Render one to six designs as images. Each full-size file is written to disk; the result gives its path, a link that opens the same design on the Glass Studio site, and a small preview to look at. To tweak a result, send a new design whose start is { link: <that link> } plus the changes.',
    designs: 'One to six design requests',
  },
  link: {
    title: 'Glass Studio: links',
    description:
      'Give exactly one of: "design" to get a link that opens that design on the Glass Studio site (nothing is rendered), or "link" to read the design JSON a Glass Studio link holds (for example one copied from the site with its Copy link button).',
    exactlyOne: 'Give exactly one of "design" or "link".',
  },
  presets: {
    title: 'Glass Studio: preset folder',
    description:
      'The preset folder holds named designs as JSON files, the same files the Glass Studio site exports and imports. action "list" names them; "get" returns one design as JSON. Nothing is changed. To store one, use glass_preset_save.',
    name: 'Preset name (get)',
  },
  presetSave: {
    title: 'Glass Studio: save a preset',
    description:
      'Store a design request in the preset folder under a name, as a JSON file the Glass Studio site can import. An existing preset of that name is kept unless overwrite is true.',
    name: 'Preset name',
    design: 'The design to save',
    overwrite: 'Replace an existing preset of the same name',
  },
  design: {
    start: 'Where the design starts. Default: the first starter preset.',
    preset: 'Name of a saved or starter preset',
    link: 'A Glass Studio link, e.g. the link from an earlier result',
    state: 'A whole design as JSON',
    format: 'A format id from glass_options (post, banner, hero, cover, story, og) or a custom pixel size',
    changes:
      'Only the settings to change, nested by group, e.g. {"glass":{"slatWidth":30}}. "shapes" replaces the whole list. See the guide in glass_options.',
    name: 'Name of the design; used in file names',
  },
  preview: 'Size of the preview image returned: none, small (384 px) or normal (768 px, default)',
  fileType: 'Image file type. Default: the design’s own (PNG unless changed).',
} as const;

/**
 * What each tool tells a client about itself, so the client knows which
 * calls need no confirmation and which are safe to send again. No tool
 * reaches outside Glass Studio, so none is "open world".
 */
export const HINTS = {
  /** Reads only: options, links, listing and reading presets. */
  reads: { readOnlyHint: true, openWorldHint: false },
  /** Makes new files on every call, so a repeat costs time and, when hosted, daily allowance. */
  renders: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  /** Saving with overwrite replaces a preset; saving the same thing again changes nothing more. */
  saves: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
} as const;

/** A file size for people: kilobytes below a megabyte, megabytes above. */
export function kb(bytes: number): string {
  return bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(2)} MB` : `${Math.max(1, Math.round(bytes / 1000))} kB`;
}

/** The lines every result ends with: the site link, then any notes. */
export function linkLines(r: { link: string; notes: string[] }): string[] {
  return [`Open on the site: ${r.link}`, ...r.notes.map((n) => `Note: ${n}`)];
}

/** The text for one rendered design. `where` is a path locally, a URL when hosted. */
export function renderLines(i: number, where: string, r: { w: number; h: number; link: string; notes: string[] }, bytes: number): string {
  return [`Design ${i + 1}: ${where}`, `${r.w} × ${r.h}, ${kb(bytes)}`, ...linkLines(r)].join('\n');
}

interface OptionsShape {
  grounds: { id: string; label: string }[];
  lights: { id: string; label: string }[];
  scenes: { id: string; label: string }[];
  formats: { id: string; label: string; w: number; h: number }[];
  starters: string[];
  saved: string[];
  guide: string;
}

/**
 * The text of glass_options. `savedLabel` names where saved presets live;
 * `outputLine` says where rendered files go (it may hold more than one line).
 */
export function optionsLines(o: OptionsShape, savedLabel: string, outputLine: string): string {
  const rows = (items: { id: string; label: string }[]) => items.map((i) => `${i.id} (${i.label})`).join(', ');
  return [
    'A design request has: start (preset | link | look | state), format, changes, name. All optional.',
    '',
    `Formats: ${o.formats.map((f) => `${f.id} (${f.label}, ${f.w} × ${f.h})`).join(', ')}; or { width, height }.`,
    `Look grounds: ${rows(o.grounds)}`,
    `Look lights: ${rows(o.lights)}`,
    `Look scenes: ${rows(o.scenes)}`,
    `Starter presets: ${o.starters.join('; ')}`,
    `${savedLabel}: ${o.saved.length ? o.saved.join('; ') : 'none yet'}`,
    outputLine,
    '',
    o.guide,
  ].join('\n');
}
