import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { writeOutput } from './files.ts';
import type { Config } from './paths.ts';
import { listPresets, savePreset } from './presets.ts';
import { HINTS, TEXT, linkLines, optionsLines, renderLines, kb } from '../../shared/toolText.ts';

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

const design = z
  .object({
    start: z
      .union([
        z.object({ preset: z.string().describe(TEXT.design.preset) }).strict(),
        z.object({ link: z.string().describe(TEXT.design.link) }).strict(),
        z.object({ look: z.object({ ground: z.string(), light: z.string(), scene: z.string() }).strict() }).strict(),
        z.object({ state: z.record(z.string(), z.unknown()).describe(TEXT.design.state) }).strict(),
      ])
      .optional()
      .describe(TEXT.design.start),
    format: z
      .union([z.string(), z.object({ width: z.number(), height: z.number() }).strict()])
      .optional()
      .describe(TEXT.design.format),
    changes: z
      .record(z.string(), z.unknown())
      .optional()
      .describe(TEXT.design.changes),
    name: z.string().optional().describe(TEXT.design.name),
  })
  .strict();

const preview = z.enum(['none', 'small', 'normal']).optional().describe(TEXT.preview);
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
      title: TEXT.options.title,
      annotations: HINTS.reads,
      description: TEXT.options.description,
      inputSchema: z.object({}),
    },
    async () => {
      try {
        const { presets, skipped } = await saved();
        const o = await studio.call('options', Object.keys(presets));
        const output = `Images and videos are written to ${cfg.outputDir} unless a call names another folder.`;
        const lines = optionsLines(o, `Saved presets (${cfg.presetDir})`, skipped.length ? `Preset files that could not be read: ${skipped.join(', ')}\n${output}` : output);
        return finish({ content: [text(lines)] });
      } catch (e) {
        return failed(e);
      }
    },
  );

  server.registerTool(
    'glass_render',
    {
      title: TEXT.render.title,
      annotations: HINTS.renders,
      description: TEXT.render.description,
      inputSchema: z.object({
        designs: z.array(design).min(1).max(6).describe(TEXT.render.designs),
        outputDir,
        fileType: z.enum(['png', 'webp', 'jpeg']).optional().describe(TEXT.fileType),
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
          content.push(text(renderLines(i, file.path, r, file.bytes)));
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
      annotations: HINTS.renders,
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
          ...linkLines(r),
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
      title: TEXT.link.title,
      annotations: HINTS.reads,
      description: TEXT.link.description,
      inputSchema: z.object({ design: design.optional(), link: z.string().optional() }),
    },
    async (args) => {
      try {
        if ((args.design === undefined) === (args.link === undefined)) throw new Error(TEXT.link.exactlyOne);
        if (args.link !== undefined) return finish({ content: [text(JSON.stringify(await studio.call('readLink', args.link), null, 2))] });
        const { presets } = await saved();
        const r = await studio.call('resolve', args.design, presets, cfg.siteUrl);
        return finish({ content: [text(linkLines(r).join('\n'))] });
      } catch (e) {
        return failed(e);
      }
    },
  );

  server.registerTool(
    'glass_presets',
    {
      title: TEXT.presets.title,
      annotations: HINTS.reads,
      description: TEXT.presets.description,
      inputSchema: z.object({
        action: z.enum(['list', 'get']),
        name: z.string().optional().describe(TEXT.presets.name),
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
        const r = await studio.call('resolve', { start: { preset: name } }, presets, cfg.siteUrl);
        return finish({ content: [text(JSON.stringify(r.state, null, 2))] });
      } catch (e) {
        return failed(e);
      }
    },
  );

  server.registerTool(
    'glass_preset_save',
    {
      title: TEXT.presetSave.title,
      annotations: HINTS.saves,
      description: TEXT.presetSave.description,
      inputSchema: z.object({
        name: z.string().optional().describe(TEXT.presetSave.name),
        design: design.optional().describe(TEXT.presetSave.design),
        overwrite: z.boolean().optional().describe(TEXT.presetSave.overwrite),
      }),
    },
    async (args) => {
      try {
        const name = args.name?.trim();
        if (!name) throw new Error('Give the preset "name".');
        if (args.design === undefined) throw new Error('Give the "design" to save.');
        const { presets } = await saved();
        const r = await studio.call('resolve', { ...args.design, name }, presets, cfg.siteUrl);
        const path = await savePreset(cfg.presetDir, { ...r.state, name }, args.overwrite === true);
        return finish({ content: [text([`Saved preset "${name}": ${path}`, ...linkLines(r)].join('\n'))] });
      } catch (e) {
        return failed(e);
      }
    },
  );
}
