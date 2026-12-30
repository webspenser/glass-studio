import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod/v4';
import { HINTS, TEXT, linkLines, optionsLines, renderLines } from '../../shared/toolText.ts';
import { options } from '../../src/agent/options';
import { resolveRequest } from '../../src/agent/request';
import type { DesignRequest } from '../../src/agent/request';
import { designLink, readDesignLink } from '../../src/link';
import type { Bucket } from './env.ts';
import { storeFile } from './files.ts';
import { RenderStopped } from './renderer.ts';
import type { RenderSession, Renderer } from './renderer.ts';

/**
 * The hosted Glass Studio tools. Same names, inputs and wording as the local
 * server's, except where the place differs: files become download links,
 * and saved presets live in the cloud library.
 *
 * Only glass_render opens a browser. Everything else is answered by the
 * site's own design code running here in the Worker.
 */

export const MAX_DESIGNS = 3;

type Block = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
type ToolResult = { content: Block[]; isError?: boolean };
type Spent = { ok: true } | { ok: false; message: string };

export interface HostedDeps {
  /** The address this Worker is served from, with no trailing slash. */
  origin: string;
  renderer: Renderer;
  bucket: Bucket;
  /** The cloud preset library, by name. */
  saved(): Promise<Record<string, unknown>>;
  /** Store a design in the cloud preset library under its name. */
  savePreset(state: { name: string }, overwrite: boolean): Promise<void>;
  /** Count n designs against the caller's daily limit. */
  spend(n: number): Promise<Spent>;
}

const text = (t: string): Block => ({ type: 'text', text: t });
const message = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const failed = (e: unknown): ToolResult => ({ content: [text(message(e))], isError: true });

function fromBase64(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// The same design input as the local server's; a test holds both to shared/design.schema.json.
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
    changes: z.record(z.string(), z.unknown()).optional().describe(TEXT.design.changes),
    name: z.string().optional().describe(TEXT.design.name),
  })
  .strict();

const PRESETS_DESCRIPTION =
  'The cloud library holds named designs, shared with the Cloud library panel on the Glass Studio site. action "list" names them; "get" returns one design as JSON. Nothing is changed. To store one, use glass_preset_save.';

const PRESET_SAVE_DESCRIPTION =
  'Store a design request in the cloud library under a name, where the Glass Studio site and later calls can use it. An existing preset of that name is kept unless overwrite is true.';

const RENDER_DESCRIPTION =
  'Render one to three designs as images. Each full-size file is stored for 30 days; the result gives its download link, a link that opens the same design on the Glass Studio site, and a small preview to look at. To tweak a result, send a new design whose start is { link: <that link> } plus the changes. Rendering runs in the cloud without a GPU: allow about 10 seconds for a link preview, 25 for a web hero or story, 45 for cover art.';

export function registerHostedTools(server: McpServer, deps: HostedDeps): void {
  const { origin, renderer, bucket, saved, savePreset, spend } = deps;
  const siteUrl = `${origin}/`;

  server.registerTool('glass_options', { title: TEXT.options.title, annotations: HINTS.reads, description: TEXT.options.description, inputSchema: z.object({}) }, async (): Promise<ToolResult> => {
    try {
      const o = options(Object.keys(await saved()));
      return { content: [text(optionsLines(o, 'Saved presets (cloud library)', 'Images are returned as download links, kept for 30 days.'))] };
    } catch (e) {
      return failed(e);
    }
  });

  server.registerTool(
    'glass_render',
    {
      title: TEXT.render.title,
      annotations: HINTS.renders,
      description: RENDER_DESCRIPTION,
      inputSchema: z.object({
        designs: z.array(design).min(1).max(MAX_DESIGNS).describe('One to three design requests'),
        fileType: z.enum(['png', 'webp', 'jpeg']).optional().describe(TEXT.fileType),
        preview: z.enum(['none', 'small', 'normal']).optional().describe(TEXT.preview),
      }),
    },
    async (args): Promise<ToolResult> => {
      let session: RenderSession | null = null;
      try {
        const allowed = await spend(args.designs.length);
        if (!allowed.ok) return failed(allowed.message);
        const presets = await saved();
        const content: Block[] = [];
        let ok = 0;
        /** The design the browser stopped at, once it has. Later designs are not attempted. */
        let stoppedAt = 0;
        for (const [i, request] of args.designs.entries()) {
          if (stoppedAt) {
            content.push(text(`Design ${i + 1} failed: not rendered, because the cloud browser stopped at design ${stoppedAt}.`));
            continue;
          }
          try {
            // Refuse a bad request here, before a browser is paid for.
            await resolveRequest(request as DesignRequest, presets);
            session ??= await renderer.open(origin);
            const r = await session.render(request, presets, { siteUrl, fileType: args.fileType, preview: args.preview ?? 'normal' });
            const file = await storeFile(bucket, r.name, fromBase64(r.base64), r.mime);
            content.push(text(renderLines(i, origin + file.path, r, file.bytes)));
            if (r.previewBase64) content.push({ type: 'image', data: r.previewBase64, mimeType: 'image/jpeg' });
            ok++;
          } catch (e) {
            if (e instanceof RenderStopped) stoppedAt = i + 1;
            content.push(text(`Design ${i + 1} failed: ${message(e)}`));
          }
        }
        return { content, ...(ok === 0 ? { isError: true } : {}) };
      } catch (e) {
        return failed(e);
      } finally {
        await session?.close().catch(() => {});
      }
    },
  );

  server.registerTool(
    'glass_link',
    { title: TEXT.link.title, annotations: HINTS.reads, description: TEXT.link.description, inputSchema: z.object({ design: design.optional(), link: z.string().optional() }) },
    async (args): Promise<ToolResult> => {
      try {
        if ((args.design === undefined) === (args.link === undefined)) throw new Error(TEXT.link.exactlyOne);
        if (args.link !== undefined) return { content: [text(JSON.stringify(await readDesignLink(args.link), null, 2))] };
        const { state, notes } = await resolveRequest(args.design as DesignRequest, await saved());
        return { content: [text(linkLines({ link: await designLink(state, siteUrl), notes }).join('\n'))] };
      } catch (e) {
        return failed(e);
      }
    },
  );

  server.registerTool(
    'glass_presets',
    {
      title: 'Glass Studio: cloud library',
      annotations: HINTS.reads,
      description: PRESETS_DESCRIPTION,
      inputSchema: z.object({
        action: z.enum(['list', 'get']),
        name: z.string().optional().describe(TEXT.presets.name),
      }),
    },
    async (args): Promise<ToolResult> => {
      try {
        const presets = await saved();
        if (args.action === 'list') {
          const names = Object.keys(presets);
          return { content: [text(['Cloud library', names.length ? `Saved presets: ${names.join('; ')}` : 'No saved presets yet.'].join('\n'))] };
        }
        const name = args.name?.trim();
        if (!name) throw new Error('Give the preset "name".');
        const { state } = await resolveRequest({ start: { preset: name } }, presets);
        return { content: [text(JSON.stringify(state, null, 2))] };
      } catch (e) {
        return failed(e);
      }
    },
  );

  server.registerTool(
    'glass_preset_save',
    {
      title: 'Glass Studio: save to the cloud library',
      annotations: HINTS.saves,
      description: PRESET_SAVE_DESCRIPTION,
      inputSchema: z.object({
        name: z.string().optional().describe(TEXT.presetSave.name),
        design: design.optional().describe(TEXT.presetSave.design),
        overwrite: z.boolean().optional().describe(TEXT.presetSave.overwrite),
      }),
    },
    async (args): Promise<ToolResult> => {
      try {
        const name = args.name?.trim();
        if (!name) throw new Error('Give the preset "name".');
        if (args.design === undefined) throw new Error('Give the "design" to save.');
        const presets = await saved();
        const { state, notes } = await resolveRequest({ ...(args.design as DesignRequest), name }, presets);
        await savePreset({ ...state, name }, args.overwrite === true);
        return { content: [text([`Saved preset "${name}" to the cloud library.`, ...linkLines({ link: await designLink(state, siteUrl), notes })].join('\n'))] };
      } catch (e) {
        return failed(e);
      }
    },
  );
}
