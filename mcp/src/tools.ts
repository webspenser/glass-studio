import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { writeOutput } from './files.ts';
import type { Config } from './paths.ts';
import { listPresets, savePreset } from './presets.ts';

/**
 * The Glass Studio tools. Design logic lives in the app's render page; a
 * tool reads the preset folder, asks the page, writes files, and reports.
 */

export type StudioMethod = 'options' | 'resolve' | 'readLink' | 'renderImage' | 'renderVideo';

/** The render page, as the tools see it. */
export interface Studio {
  /** Call window.glassStudio[method](...args) in the page. Rejects with the page's own message. */
  call(method: StudioMethod, ...args: unknown[]): Promise<any>;
  /** A sentence to pass on when the built app is older than its source, else null. */
  staleNote(): Promise<string | null>;
}

type Block = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
type ToolResult = { content: Block[]; isError?: boolean };

const text = (t: string): Block => ({ type: 'text', text: t });
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const failed = (e: unknown): ToolResult => ({ content: [text(message(e))], isError: true });
const kb = (bytes: number): string => (bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(2)} MB` : `${Math.max(1, Math.round(bytes / 1000))} kB`);

const design = z
  .object({
    start: z
      .union([
        z.object({ preset: z.string().describe('Name of a saved or starter preset') }).strict(),
        z.object({ link: z.string().describe('A Glass Studio link, e.g. the link from an earlier result') }).strict(),
        z.object({ look: z.object({ ground: z.string(), light: z.string(), scene: z.string() }).strict() }).strict(),
        z.object({ state: z.record(z.string(), z.unknown()).describe('A whole design as JSON') }).strict(),
      ])
      .optional()
      .describe('Where the design starts. Default: the first starter preset.'),
    format: z
      .union([z.string(), z.object({ width: z.number(), height: z.number() }).strict()])
      .optional()
      .describe('A format id from glass_options (post, banner, hero, cover, story, og) or a custom pixel size'),
    changes: z
      .record(z.string(), z.unknown())
      .optional()
      .describe('Only the settings to change, nested by group, e.g. {"glass":{"slatWidth":30}}. "shapes" replaces the whole list. See the guide in glass_options.'),
    name: z.string().optional().describe('Name of the design; used in file names'),
  })
  .strict();

const preview = z.enum(['none', 'small', 'normal']).optional().describe('Size of the preview image returned: none, small (384 px) or normal (768 px, default)');
const outputDir = z.string().optional().describe('Absolute folder to write into. Default: the configured Glass Studio output folder.');

export function registerTools(server: McpServer, deps: { cfg: Config; studio: Studio }): void {
  const { cfg, studio } = deps;

  /** Append the stale-build note, when there is one, as the last text. */
  const finish = async (result: ToolResult): Promise<ToolResult> => {
    const note = await studio.staleNote().catch(() => null);
    return note ? { ...result, content: [...result.content, text(note)] } : result;
  };
  const saved = () => listPresets(cfg.presetDir);

  server.registerTool(
    'glass_options',
    {
      title: 'Glass Studio: options',
      description:
        'Start here. Lists what a Glass Studio design can be built from: output formats, quick looks (ground, light, scene), starter and saved presets, and a guide to every setting a design request can change.',
      inputSchema: z.object({}),
    },
    async () => {
      try {
        const { presets, skipped } = await saved();
        const o = await studio.call('options', Object.keys(presets));
        const rows = (items: { id: string; label: string }[]) => items.map((i) => `${i.id} (${i.label})`).join(', ');
        const lines = [
          'A design request has: start (preset | link | look | state), format, changes, name. All optional.',
          '',
          `Formats: ${o.formats.map((f: { id: string; label: string; w: number; h: number }) => `${f.id} (${f.label}, ${f.w} × ${f.h})`).join(', ')}; or { width, height }.`,
          `Look grounds: ${rows(o.grounds)}`,
          `Look lights: ${rows(o.lights)}`,
          `Look scenes: ${rows(o.scenes)}`,
          `Starter presets: ${o.starters.join('; ')}`,
          `Saved presets (${cfg.presetDir}): ${o.saved.length ? o.saved.join('; ') : 'none yet'}`,
          ...(skipped.length ? [`Preset files that could not be read: ${skipped.join(', ')}`] : []),
          `Images and videos are written to ${cfg.outputDir} unless a call names another folder.`,
          '',
          o.guide,
        ];
        return finish({ content: [text(lines.join('\n'))] });
      } catch (e) {
        return failed(e);
      }
    },
  );

  server.registerTool(
    'glass_render',
    {
      title: 'Glass Studio: render images',
      description:
        'Render one to six designs as images. Each full-size file is written to disk; the result gives its path, a link that opens the same design on the Glass Studio site, and a small preview to look at. To tweak a result, send a new design whose start is { link: <that link> } plus the changes.',
      inputSchema: z.object({
        designs: z.array(design).min(1).max(6).describe('One to six design requests'),
        outputDir,
        fileType: z.enum(['png', 'webp', 'jpeg']).optional().describe('Image file type. Default: the design’s own (PNG unless changed).'),
        preview,
      }),
    },
    async (args) => {
      const content: Block[] = [];
      let ok = 0;
      for (const [i, request] of args.designs.entries()) {
        try {
          const { presets } = await saved();
          const r = await studio.call('renderImage', request, presets, { siteUrl: cfg.siteUrl, fileType: args.fileType, preview: args.preview ?? 'normal' });
          const file = await writeOutput(args.outputDir ?? cfg.outputDir, r.name, r.base64);
          content.push(text([`Design ${i + 1}: ${file.path}`, `${r.w} × ${r.h}, ${kb(file.bytes)}`, `Open on the site: ${r.link}`, ...r.notes.map((n: string) => `Note: ${n}`)].join('\n')));
          if (r.previewBase64) content.push({ type: 'image', data: r.previewBase64, mimeType: 'image/jpeg' });
          ok++;
        } catch (e) {
          content.push(text(`Design ${i + 1} failed: ${message(e)}`));
        }
      }
      return finish({ content, ...(ok === 0 ? { isError: true } : {}) });
    },
  );

  server.registerTool(
    'glass_render_video',
    {
      title: 'Glass Studio: render a video loop',
      description:
        'Render one design as a seamless MP4 loop (H.264, 30 fps). Takes around twenty seconds. The file is written to disk; the result gives its path, a link to the design, and a preview frame. Motion is turned on if the design has it off.',
      inputSchema: z.object({ design, outputDir, preview }),
    },
    async (args) => {
      try {
        const { presets } = await saved();
        const r = await studio.call('renderVideo', args.design, presets, { siteUrl: cfg.siteUrl, preview: args.preview ?? 'normal' });
        const file = await writeOutput(args.outputDir ?? cfg.outputDir, r.name, r.base64);
        const lines = [
          `Video: ${file.path}`,
          `${r.w} × ${r.h}, ${r.seconds} s, ${r.frames} frames, ${kb(file.bytes)}`,
          `Open on the site: ${r.link}`,
          ...r.notes.map((n: string) => `Note: ${n}`),
          ...r.notices,
        ];
        const content: Block[] = [text(lines.join('\n'))];
        if (r.previewBase64) content.push({ type: 'image', data: r.previewBase64, mimeType: 'image/jpeg' });
        return finish({ content });
      } catch (e) {
        return failed(e);
      }
    },
  );

  server.registerTool(
    'glass_link',
    {
      title: 'Glass Studio: links',
      description:
        'Give exactly one of: "design" to get a link that opens that design on the Glass Studio site (nothing is rendered), or "link" to read the design JSON a Glass Studio link holds (for example one copied from the site with its Copy link button).',
      inputSchema: z.object({ design: design.optional(), link: z.string().optional() }),
    },
    async (args) => {
      try {
        if ((args.design === undefined) === (args.link === undefined)) throw new Error('Give exactly one of "design" or "link".');
        if (args.link !== undefined) return finish({ content: [text(JSON.stringify(await studio.call('readLink', args.link), null, 2))] });
        const { presets } = await saved();
        const r = await studio.call('resolve', args.design, presets, cfg.siteUrl);
        return finish({ content: [text([`Open on the site: ${r.link}`, ...r.notes.map((n: string) => `Note: ${n}`)].join('\n'))] });
      } catch (e) {
        return failed(e);
      }
    },
  );

  server.registerTool(
    'glass_presets',
    {
      title: 'Glass Studio: preset folder',
      description:
        'The preset folder holds named designs as JSON files, the same files the Glass Studio site exports and imports. action "list" names them; "get" returns one design as JSON; "save" stores a design request under a name (pass overwrite to replace an existing one).',
      inputSchema: z.object({
        action: z.enum(['list', 'get', 'save']),
        name: z.string().optional().describe('Preset name (get, save)'),
        design: design.optional().describe('The design to save (save)'),
        overwrite: z.boolean().optional().describe('Replace an existing preset of the same name (save)'),
      }),
    },
    async (args) => {
      try {
        const { presets, skipped } = await saved();
        if (args.action === 'list') {
          const names = Object.keys(presets);
          const lines = [`Preset folder: ${cfg.presetDir}`, names.length ? `Saved presets: ${names.join('; ')}` : 'No saved presets yet.'];
          if (skipped.length) lines.push(`Files that could not be read: ${skipped.join(', ')}`);
          return finish({ content: [text(lines.join('\n'))] });
        }
        const name = args.name?.trim();
        if (!name) throw new Error('Give the preset "name".');
        if (args.action === 'get') {
          const r = await studio.call('resolve', { start: { preset: name } }, presets, cfg.siteUrl);
          return finish({ content: [text(JSON.stringify(r.state, null, 2))] });
        }
        if (args.design === undefined) throw new Error('Give the "design" to save.');
        const r = await studio.call('resolve', { ...args.design, name }, presets, cfg.siteUrl);
        const path = await savePreset(cfg.presetDir, { ...r.state, name }, args.overwrite === true);
        return finish({ content: [text([`Saved preset "${name}": ${path}`, `Open on the site: ${r.link}`, ...r.notes.map((n: string) => `Note: ${n}`)].join('\n'))] });
      } catch (e) {
        return failed(e);
      }
    },
  );
}
