# Glass Studio MCP Server Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A local MCP server that lets an agent render Glass Studio stills and MP4 loops to disk, see a preview, exchange designs with the live site by link, and keep presets in a folder.

**Architecture:** All design logic (request resolver, settings table, link codec, format picking) is pure TypeScript in `src/`, shared by the site and by a new no-UI page `render.html`. A thin Node server in `mcp/` serves `dist/` on localhost, drives the installed Chrome headless with `playwright-core`, calls `window.glassStudio` on the render page, and writes files. The Node side never imports `src/`: one implementation, running in the page.

**Tech Stack:** TypeScript, Vite (two HTML entries), Vitest, Node 22 (runs the server's TypeScript directly through built-in type stripping), `@modelcontextprotocol/server` 2.x over stdio, `zod` 4, `playwright-core` with `channel: 'chrome'`.

**Spec:** `docs/superpowers/specs/2026-12-20-mcp-server-design.md`

## Global Constraints

- Work on a branch `mcp-server`, not on `main`. Commit only as the commit steps say; do not push.
- Task 1 is a gate. If it fails after both allowed fallbacks, stop and report; build nothing else.
- One renderer and one export path: the render page calls `exportImage` and `exportVideo` unchanged. Do not modify `src/renderer/**`, `src/shaders/**`, `src/export.ts` rendering logic, or `src/video.ts`.
- The render page must not read or write `localStorage`.
- The eight baseline still hashes must stay unchanged (`6835fa830158828d`, `d8b4ec64c40d419b`, `f5e5e1c952a52d99`, `472790d311729a49`, `59a6e3eb9f09ee18`, `61767fc83bdaea97`, `be5d0a51f38b8ef8`, `ccbafbcba9a535e0`); the panel's behaviour must not change except for the new "Copy link" button.
- Everything from a link or a preset file passes through `normalizeState` before use.
- Full-size image or video bytes never go into a tool result. Previews only.
- Nothing is overwritten silently: output files get a counter, presets need `overwrite: true`.
- At most six designs per image call; one video per call.
- The local static server binds `127.0.0.1` only.
- Site address for links: env `GLASS_STUDIO_SITE_URL`, default `https://glass-studio.webspenser.workers.dev/`.
- Folders: env `GLASS_STUDIO_OUTPUT_DIR` default `~/Pictures/Glass Studio`; env `GLASS_STUDIO_PRESET_DIR` default `~/Documents/Glass Studio/presets`.
- Link format: `<site>#d=1.<base64url(deflate-raw(JSON))>`.
- Preview sizes (longest side, JPEG quality 0.8): `small` 384, `normal` 768, `none`.
- Chrome closes after 5 idle minutes and on stdin close, SIGINT, SIGTERM.
- Code comments and docs in plain prose. Library usage: check current docs with `npx ctx7@latest docs /modelcontextprotocol/typescript-sdk "<question>"` before writing SDK code.
- Root test command: `npm test`. Root type check: `npm run typecheck`. Server tests: `npm --prefix mcp test`.

## Review Focus

1. A design request with a misspelled or mistyped setting (`glass.slatWidht`, `post.grain: "high"`): the caller expects an error naming the setting, not a picture that silently ignores it. (Task 5)
2. A link that is truncated, has an unknown version prefix, or decodes to non-JSON: the site and the server expect a clear error and no crash; the site starts normally. (Tasks 3, 7)
3. One of six designs fails (unknown preset name): the other five still render and the failure is reported for that one. (Task 9)
4. Two output files with the same name in one call or across calls: both survive. A preset name with slashes or dots (`../x`) cannot escape the preset folder. (Task 8)
5. The agent client is killed while a video renders: no Chrome process is left. (Tasks 8, 10)

---

### Task 1: Gate: headless Chrome can do what the renderer needs

**Files:**
- Create: `mcp/package.json`, `mcp/tsconfig.json`, `mcp/scripts/check-chrome.ts`
- Modify: `.gitignore` (add `mcp/node_modules`), `vitest.config.ts` (create at root with `test.include: ['src/**/*.test.ts']`)

**Interfaces:**
- Produces: `mcp/` package (`"type": "module"`, `"private": true`, deps `@modelcontextprotocol/server@^2.6.0`, `zod@^4`, `playwright-core@^1.66.1`; devDeps `typescript`, `vitest`, `@types/node`; scripts `test: vitest run`, `typecheck: tsc --noEmit`, `check-chrome: node scripts/check-chrome.ts`). `tsconfig`: `module: NodeNext`, `noEmit`, `allowImportingTsExtensions`, `erasableSyntaxOnly`, `strict`, `types: ["node"]`. All relative imports in `mcp/` use the `.ts` extension.
- Produces: launch options that passed, recorded as `export const CHROME_LAUNCH = { channel: 'chrome', headless: <bool>, args: [...] }` in `mcp/src/chrome.ts` (create this file in this task with only that constant).

- [ ] **Step 1:** Create the package and install: `npm --prefix mcp install`.
- [ ] **Step 2:** Write `check-chrome.ts`. It launches Chrome with `CHROME_LAUNCH`, opens `about:blank`, and evaluates one function returning `{ webgl2: boolean, halfFloat: boolean (getExtension('EXT_color_buffer_half_float') !== null), renderer: string (UNMASKED_RENDERER_WEBGL), h264: boolean (await VideoEncoder.isConfigSupported({ codec: 'avc1.640028', width: 1920, height: 1080, bitrate: 4_500_000, framerate: 30 }) → supported) }`. Prints the JSON, closes Chrome, exits 0 only if `webgl2 && halfFloat && h264` and `renderer` does not match `/swiftshader|llvmpipe|software/i`.
- [ ] **Step 3:** Run: `npm --prefix mcp run check-chrome`. Expected: exit 0, `renderer` names Apple/Metal hardware.
- [ ] **Step 4:** If it fails, try in order and re-run after each: (a) `args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist']` with `headless: true`; (b) `headless: false` with `args: ['--window-position=-32000,-32000', '--window-size=400,300']`. Record whichever passes in `CHROME_LAUNCH`. If none passes: stop the whole plan and report the printed JSON.
- [ ] **Step 5:** Run `npm test` at the root. Expected: 51 passing (the new root Vitest config must not change the count).
- [ ] **Step 6:** Commit: `git add mcp/package.json mcp/package-lock.json mcp/tsconfig.json mcp/scripts mcp/src/chrome.ts .gitignore vitest.config.ts && git commit -m "Add the MCP package and the headless Chrome capability check"`.

### Task 2: One shared function for picking a format

**Files:**
- Create: `src/format.ts`, `src/format.test.ts`
- Modify: `src/app.ts:213-225` (`enforceCropAspect` delegates), `src/ui/panel.ts:453-463` (format change handler calls `applyFormat`)

**Interfaces:**
- Produces:
  - `enforceCropAspect(crop: CropSettings, anchor?: 'center' | 'topleft'): void`: the body now in `App.enforceCropAspect`, moved verbatim.
  - `applyFormat(state: StudioState, formatId: string): boolean`: for a known id sets `crop.target`, `crop.aspect = 'custom'`, `customW/H`, `export.width`, then `enforceCropAspect(crop, 'center')`; returns false and changes nothing for an unknown id.
  - `applySize(state: StudioState, w: number, h: number): void`: same with `crop.target = ''`.

- [ ] **Step 1: Failing tests** in `src/format.test.ts`:
  - `applyFormat(defaultState(), 'hero')` → `crop.target === 'hero'`, `customW === 1920`, `customH === 1080`, `export.width === 1920`, `crop.w / crop.h` ≈ 16/9 (6 decimals), `crop.w * crop.h` ≈ 640000 (area kept), crop centre still (0, 0).
  - `applyFormat(s, 'nope')` returns false and leaves `s` deep-equal to before.
  - `applySize(s, 1000, 500)` → `target === ''`, ratio 2, `export.width === 1000`.
- [ ] **Step 2:** `npx vitest run src/format.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement `src/format.ts`; make `App.enforceCropAspect` a one-line call; replace the six lines in the panel handler with `applyFormat(st, ev.value)` (keep `this.rebuild()`).
- [ ] **Step 4:** `npm test && npm run typecheck`. Expected: all pass, 54 tests.
- [ ] **Step 5:** Commit `"Pull format picking into a shared pure function"`.

### Task 3: Link codec

**Files:**
- Create: `src/link.ts`, `src/link.test.ts`

**Interfaces:**
- Produces:
  - `class LinkError extends Error`
  - `encodeDesign(state: StudioState): Promise<string>` → `'1.' + base64url(deflate-raw(JSON.stringify(state)))`, using `CompressionStream('deflate-raw')`.
  - `designLink(state: StudioState, siteUrl: string): Promise<string>` → `siteUrl` (hash stripped) + `'#d=' + payload`.
  - `readDesignLink(input: string): Promise<StudioState>`: accepts a full URL, a bare `#d=…` hash, or a bare payload; returns `normalizeState(parsed)`. Throws `LinkError` with one of these messages: `'This is not a Glass Studio link.'` (no `d=` payload), `'This link was made by a newer Glass Studio.'` (version prefix not `1.`), `'This link is damaged and cannot be read.'` (base64, inflate or JSON failure, or JSON that is not an object).
  - `hasDesignLink(hash: string): boolean` → true when the hash starts with `#d=`.

- [ ] **Step 1: Failing tests:**
  - round trip: for every `starterPresets()` entry `s`, `readDesignLink(await designLink(s, 'https://x.test/'))` deep-equals `normalizeState(s)` with shape `id`s removed from both sides.
  - payload uses only `[A-Za-z0-9_.-]`; the link for the first starter is under 4000 characters.
  - `readDesignLink('https://x.test/')` rejects with `'This is not a Glass Studio link.'`; `'#d=2.abc'` rejects with the newer-version message; `'#d=1.!!!'` and a valid payload cut in half reject with the damaged message; a payload encoding the JSON `5` rejects with the damaged message.
  - `designLink(s, 'https://x.test/#old')` contains exactly one `#`.
- [ ] **Step 2:** Run the file. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm test`. Expected: all pass.
- [ ] **Step 5:** Commit `"Add the design link codec"`.

### Task 4: Settings table

**Files:**
- Create: `src/agent/settings.ts`, `src/agent/settings.test.ts`

**Interfaces:**
- Produces:
  - `type SettingSpec = { path: string; meaning: string; kind: 'number' | 'boolean' | 'color' | 'choice'; min?: number; max?: number; choices?: readonly (string | number)[] }`
  - `SETTINGS: SettingSpec[]`: paths `name` is excluded; groups `background.*`, `glass.*`, `lighting.*`, `post.*`, `motion.*`, `crop.x|y|w|h|aspect|customW|customH`, `export.width|format|quality|supersample`.
  - `SHAPE_SETTINGS: SettingSpec[]`: paths are `Shape` field names without prefix.
  - `NOT_OFFERED: string[]` = `['version', 'name', 'crop.visible', 'crop.target', 'export.filePattern']`; `SHAPE_NOT_OFFERED = ['id', 'motionKey']`. (`name` and the format are set through the request's own `name` and `format` fields.)
  - `checkValue(spec: SettingSpec, value: unknown): { ok: true; value: unknown; clamped: boolean } | { ok: false; reason: string }`: wrong type or a value outside `choices` is `ok: false`; a number outside `min..max` is clamped with `clamped: true`; `color` must match `/^#[0-9a-fA-F]{6}$/`.
  - `settingsGuide(): string`: plain text, one line per setting: `path (kind, range or choices): meaning`, grouped under headings, shapes last.

Ranges: copy `min`, `max` and `options` from the Tweakpane binding of the same field in `src/ui/panel.ts`. Where the panel has none, use the limits `normalizeState`/`sanitizeMotion` enforce (`motion.amount` 0–2, `motion.duration` choices `LOOP_DURATIONS`, `motion.phase` 0–1) or, failing that, no range. Meanings: one line each, taken from the field comments in `src/state.ts`.

- [ ] **Step 1: Failing tests:**
  - coverage: every leaf path of `defaultState()` except under `shapes` is in `SETTINGS` or `NOT_OFFERED`, and no path is in both; every key of `makeShape()` is in `SHAPE_SETTINGS` or `SHAPE_NOT_OFFERED`.
  - every `SETTINGS` path exists in `defaultState()` and `checkValue(spec, <its default>)` is `{ ok: true, clamped: false }` (defaults lie inside their ranges).
  - `checkValue` on `glass.ior`: `'high'` → not ok; `999` → ok, clamped to max; on `glass.profile`: `'wavy'` → not ok; on a colour: `'red'` → not ok, `'#A0b1C2'` → ok.
  - `settingsGuide()` contains a line starting `glass.slatWidth (` and one starting `rotation (`.
- [ ] **Step 2:** Run. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm test && npm run typecheck`. Expected: pass.
- [ ] **Step 5:** Commit `"Add the settings table agents read and are checked against"`.

### Task 5: Design request resolver

**Files:**
- Create: `src/agent/request.ts`, `src/agent/request.test.ts`
- Modify: `src/presets.ts` (export `lookPreset`; give it an optional size: `lookPreset(name, format: string | { w: number; h: number }, cropW, look)`)

**Interfaces:**
- Consumes: `applyFormat`, `applySize` (Task 2); `readDesignLink` (Task 3); `SETTINGS`, `SHAPE_SETTINGS`, `checkValue` (Task 4); `starterPresets`, `lookPreset`, `applyLook`, `GROUNDS`, `LIGHTS`, `SCENES`, `FORMATS`, `normalizeState`, `makeShape`.
- Produces:
  ```ts
  type DesignStart =
    | { preset: string }            // saved preset first, then starter, by exact name
    | { link: string }
    | { look: { ground: string; light: string; scene: string } }
    | { state: unknown };
  interface DesignRequest {
    start?: DesignStart;            // default: first starter preset
    format?: string | { width: number; height: number };
    changes?: Record<string, unknown>;   // nested like StudioState; `shapes` replaces the list
    name?: string;
  }
  class RequestError extends Error {}
  resolveRequest(req: DesignRequest, saved: Record<string, unknown>): Promise<{ state: StudioState; notes: string[] }>
  ```
- Order: start → format → changes → `name` → `normalizeState` → `enforceCropAspect(crop, 'center')`.
  - `look` start: `lookPreset('Untitled', format ?? 'hero', 1200, look)`, and the format step is then skipped. Unknown ground, light or scene → `RequestError` naming it and listing the valid ids.
  - `preset` not found → `RequestError("No preset named \"X\". Saved: …; starters: …")`.
  - Unknown format id → `RequestError` listing the format ids. Custom size: both integers 16–8192, else `RequestError`.
  - `changes`: each leaf is looked up by its dotted path. Unknown path or `checkValue` not ok → `RequestError("Unknown setting \"glass.slatWidht\".")` / `("Setting \"post.grain\" …reason")`. A path in `NOT_OFFERED` → `RequestError` saying it is set by the server. Clamped → note `"glass.ior 999 is outside 1–2.5; used 2.5."`. `shapes` must be an array of objects checked field by field against `SHAPE_SETTINGS`; each becomes `makeShape(fields)`.
  - Changing `crop.aspect`, `customW`, `customH`, or `export.width` when a named `format` is also given → `RequestError` (the format sets them).

- [ ] **Step 1: Failing tests:**
  - `{}` resolves to `normalizeState(starterPresets()[0])` (ids aside), no notes.
  - `{ start: { preset: 'Mine' } }` with `saved = { Mine: <state named Mine> }` wins over a starter; a starter name resolves when not saved; unknown name rejects with both lists in the message.
  - `{ start: { look: { ground: 'paper', light: 'eucalyptus', scene: 'beam' } }, format: 'hero' }` deep-equals `lookPreset('Untitled', 'hero', 1200, {...})` after `normalizeState`; with `format: { width: 1000, height: 500 }` → `export.width === 1000`, ratio 2, `crop.target === ''`.
  - `{ format: 'story' }` → `crop.target === 'story'`, `export.width === 1080`.
  - `{ changes: { glass: { slatWidth: 40 }, post: { grain: 0.1 } } }` changes exactly those two leaves.
  - `{ changes: { glass: { slatWidht: 40 } } }` rejects, message contains `glass.slatWidht`; `{ changes: { post: { grain: 'high' } } }` rejects, message contains `post.grain`; `{ changes: { export: { filePattern: 'x' } } }` rejects.
  - `{ changes: { glass: { ior: 999 } } }` resolves with one note and the max value.
  - `{ changes: { shapes: [{ type: 'circle', color: '#ffffff', width: 300 }] } }` → one shape with those fields and defaults elsewhere; `shapes: [{ kind: 'x' }]` rejects naming `shapes[0].kind`.
  - `{ start: { link } }` for a link made from the second starter resolves to it; a damaged link rejects with the `LinkError` message.
  - `{ name: 'Blog cover' }` → `state.name === 'Blog cover'`.
  - `{ format: 'hero', changes: { export: { width: 500 } } }` rejects.
- [ ] **Step 2:** Run. Expected: FAIL, module not found.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** `npm test && npm run typecheck`. Expected: pass.
- [ ] **Step 5:** Commit `"Add the design request resolver"`.

### Task 6: Render page

**Files:**
- Create: `render.html` (repo root; a hidden `<canvas id="gl">` and the script tag), `src/render.ts`, `src/agent/api.ts`, `src/agent/api.test.ts`
- Modify: `vite.config.ts` (`build.rollupOptions.input = { main: 'index.html', render: 'render.html' }`; `define: { __BUILD_ID__: JSON.stringify(<git rev-parse --short HEAD, plus '-dirty' when git status --porcelain is non-empty, 'unknown' if git fails>) }`), `src/glsl.d.ts` or a new `src/build.d.ts` (`declare const __BUILD_ID__: string`)

**Interfaces:**
- Consumes: `resolveRequest`, `designLink`, `readDesignLink`, `settingsGuide`, `exportImage`, `exportVideo`, `Renderer`.
- Produces, in `src/agent/api.ts` (pure parts, testable) and wired to `window.glassStudio` in `src/render.ts`:
  ```ts
  interface GlassStudioApi {
    buildId: string;
    capabilities(): { webgl2: boolean; hdr: boolean };
    options(savedNames: string[]): { grounds; lights; scenes; formats; starters: string[]; saved: string[]; guide: string };
      // grounds/lights/scenes: { id, label }[]; formats: { id, label, w, h }[]
    resolve(req, saved, siteUrl): Promise<{ state: StudioState; notes: string[]; link: string }>;
    readLink(link: string): Promise<StudioState>;
    renderImage(req, saved, opts: { siteUrl: string; fileType?: 'png' | 'webp' | 'jpeg'; preview: 'none' | 'small' | 'normal' }):
      Promise<{ name: string; mime: string; w: number; h: number; base64: string; previewBase64: string | null; link: string; notes: string[]; state: StudioState }>;
    renderVideo(req, saved, opts: { siteUrl: string; preview: 'none' | 'small' | 'normal' }):
      Promise<{ name: string; w: number; h: number; frames: number; seconds: number; base64: string; previewBase64: string | null; link: string; notes: string[]; notices: string[] }>;
  }
  ```
  - `fileType`, when given, overrides `state.export.format` before export (so the name's extension follows).
  - `renderVideo`: if `motion.enabled` is false, set it true and add the note `"Motion was off in this design; turned on with its saved motion settings."` The link carries the state as rendered.
  - Preview: draw the exported blob (for video: a still from `exportImage` at the design's current moment) onto a 2D canvas scaled so the longest side is the preview size, never upscaled, encode JPEG 0.8. Helper `previewSize(w, h, longest): { w, h }` lives in `api.ts`.
  - `base64` from a `Blob`: helper `blobToBase64(blob): Promise<string>` using `FileReader.readAsDataURL` in the page.
  - Errors thrown to the caller keep their message (`RequestError`, `LinkError`, `VideoUnsupportedError`).

- [ ] **Step 1: Failing tests** (`api.test.ts`, pure helpers only): `previewSize(1920, 1080, 768)` → `{ w: 768, h: 432 }`; `previewSize(1080, 1920, 384)` → `{ w: 216, h: 384 }`; `previewSize(300, 200, 768)` → `{ w: 300, h: 200 }`; `options(['Mine'])` has `formats.length === FORMATS.length`, `saved` equal to `['Mine']`, `starters` equal to the starter names, and `guide` containing `glass.slatWidth`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement `api.ts`, `render.ts`, `render.html`, the Vite config change.
- [ ] **Step 4:** `npm test && npm run build`. Expected: tests pass; `dist/render.html` exists; `grep -c localStorage dist/assets/render-*.js` may be non-zero only through `presets.ts`. Confirm by reading `src/render.ts` and `src/agent/**` that nothing they call touches `localStorage` (`starterPresets` and `lookPreset` do not).
- [ ] **Step 5:** Commit `"Add the no-UI render page"`.

### Task 7: Site: open links, keep the previous design, copy a link

**Files:**
- Create: `src/linkOpen.ts`, `src/linkOpen.test.ts`
- Modify: `src/main.ts`, `src/ui/panel.ts` (Presets folder: button `Copy link` after `Export current as JSON`; a public method `loadDesign(s: StudioState)` wrapping the existing private `load`), `index.html` (add `<div id="notice" hidden><span></span><button type="button"></button></div>`), `src/style.css` (style `#notice` like `#error`, with a button)

**Interfaces:**
- Consumes: `readDesignLink`, `hasDesignLink`, `designLink` (Task 3).
- Produces in `src/linkOpen.ts`:
  - `PREVIOUS_KEY = 'fluted-glass-studio.previous.v1'`
  - `stashPrevious(current: StudioState | null, storage: Pick<Storage, 'setItem' | 'removeItem'>): void`: stores JSON, or removes the key when `current` is null; storage errors are swallowed.
  - `takePrevious(storage: Pick<Storage, 'getItem' | 'removeItem'>): StudioState | null`: returns `normalizeState` of the stored design and removes the key; null when absent or unreadable.
  - `SITE_URL = location.origin + location.pathname` is computed in `main.ts`, not here.
- Behaviour in `main.ts`:
  - At boot: if `hasDesignLink(location.hash)`, read it. On success: `stashPrevious(loadLastSession(), localStorage)`, boot the app with the linked design, `history.replaceState(null, '', location.pathname + location.search)`, show the notice `Opened a design from a link.` with button `Go back to my previous design` (button hidden when there was no last session). On `LinkError`: clear the hash, boot normally, `showError(e.message)`.
  - On `hashchange` with a design link: same, using `app.snapshot()` as the design to stash and `panel.loadDesign(state)` to load.
  - The button: `takePrevious(localStorage)` → `panel.loadDesign(it)`, hide the notice. The notice also hides after the next link opens (replaced) and has no timer.
  - `Copy link`: `navigator.clipboard.writeText(await designLink(app.snapshot(), SITE_URL))`, then the status line or error banner says `Link copied.`; on clipboard failure `showError` with the link text so it can be copied by hand.
  - Boot is async now because of the link read; nothing renders before the read finishes.

- [ ] **Step 1: Failing tests** (`linkOpen.test.ts`, with a `Map`-backed fake storage): stash then take returns the design (ids aside) and a second take returns null; `stashPrevious(null, s)` removes an existing entry; take with `'{bad'` stored returns null and removes it; a storage whose `setItem` throws does not throw out of `stashPrevious`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement all of the above.
- [ ] **Step 4:** `npm test && npm run typecheck && npm run build`. Expected: pass.
- [ ] **Step 5: Browser check** (`npm run dev`, any browser automation available): (a) load the site, change a setting, wait 1 s, note `JSON.stringify(studio.snapshot())` without ids; (b) open a link made with `Copy link` from another preset: the linked design shows, the address bar has no hash, the notice shows; (c) press the button: the snapshot equals (a); (d) open `#d=1.broken`: the normal session loads and the error banner shows the damaged message; (e) paste a link into the open tab's address bar: it loads without a reload. Expected: all five hold, no console errors.
- [ ] **Step 6:** Commit `"Open designs from links on the site without losing the previous design"`.

### Task 8: Server core: files, presets, browser session

**Files:**
- Create: `mcp/src/paths.ts`, `mcp/src/files.ts`, `mcp/src/presets.ts`, `mcp/src/static.ts`, `mcp/src/session.ts`, and a `.test.ts` beside `paths`, `files`, `presets`, `static`
- Modify: `mcp/src/chrome.ts` (unchanged constant; nothing else)

**Interfaces:**
- Consumes: `CHROME_LAUNCH` (Task 1); `window.glassStudio` (Task 6).
- Produces:
  - `paths.ts`: `config(env = process.env): { outputDir: string; presetDir: string; siteUrl: string; distDir: string; srcDir: string }` (`distDir` = repo `dist`, resolved from `import.meta.url`; `~` expanded; `siteUrl` always ends with `/`).
  - `files.ts`: `freeName(dir: string, name: string): Promise<string>` → `name`, else `stem-2.ext`, `stem-3.ext`…; `writeOutput(dir: string, name: string, base64: string): Promise<{ path: string; bytes: number }>`: requires an absolute `dir` (else throws `'The output folder must be an absolute path.'`), creates it, strips any directory part and characters outside `[A-Za-z0-9._ -]` from `name`, rejects extensions other than `png|jpg|webp|mp4`, writes with flag `wx` and retries with the next counter on `EEXIST`.
  - `presets.ts`: `slugName(name: string): string` (lowercase, `[^a-z0-9]+` → `-`, trimmed; empty → throws `'A preset needs a name.'`); `listPresets(dir): Promise<{ presets: Record<string, unknown>; skipped: string[] }>` (reads `*.json`; an object with a string `name` is one preset keyed by that name, else keyed by the file stem; an array contributes each object element; unparsable files go in `skipped`; a missing folder is empty, not an error); `savePreset(dir, state: { name: string }, overwrite: boolean): Promise<string>` → writes `<slug>.json` as `JSON.stringify(state, null, 2)`, throws `'A preset named "X" already exists. Pass overwrite to replace it.'` when the file exists and `overwrite` is false; returns the path.
  - `static.ts`: `serveDist(distDir): Promise<{ url: string; close(): Promise<void> }>`: `node:http` on `127.0.0.1:0`, GET only, resolves paths inside `distDir` (anything escaping → 404), content types for `html js css json map svg png`.
  - `session.ts`: `class Session { constructor(cfg, idleMs = 300_000); run<T>(fn: (page: Page) => Promise<T>): Promise<T>; close(): Promise<void>; staleNote(): Promise<string | null> }`. `run` queues calls one at a time; on first use checks `dist/render.html` exists (else throws `'Glass Studio is not built. Run "npm run build" in <repo>.'`), starts `serveDist`, launches Chrome (launch failure → `'Google Chrome was not found. Install Chrome to use Glass Studio rendering.'`), opens `render.html`, waits for `window.glassStudio`, and checks `capabilities()` (not webgl2 or not hdr → throws naming which). Page default timeout 180 s. Idle timer restarts after each call and calls `close()`. `close()` is safe to call twice and closes browser and static server. If the page crashed or closed, the next `run` starts a fresh one. `staleNote()` returns `'The built app is older than the source; run "npm run build" so renders match your latest changes.'` when the newest mtime under `src/` is later than `dist/render.html`'s, else null.

- [ ] **Step 1: Failing tests:**
  - `paths`: env overrides apply; `~/x` expands to the home folder; `siteUrl` gains a trailing slash; defaults match Global Constraints.
  - `files` (in a temp folder): writing `a.png` twice gives `a.png` and `a-2.png`, both present; `writeOutput('rel', …)` throws; name `'../../evil.png'` lands inside the folder as `evil.png`; name `x.sh` throws.
  - `presets`: `slugName('Blog Cover!')` → `'blog-cover'`; `slugName('../..')` throws; save then list returns it by name; second save without overwrite throws and with overwrite replaces; a file `[a, b]` lists two; a file `{bad` appears in `skipped`; a missing folder lists empty.
  - `static`: serves a temp file with 200; `GET /../package.json` and an encoded `%2e%2e` path give 404; the server's address is `127.0.0.1`.
- [ ] **Step 2:** `npm --prefix mcp test`. Expected: FAIL, modules not found.
- [ ] **Step 3:** Implement the five modules.
- [ ] **Step 4:** `npm --prefix mcp test && npm --prefix mcp run typecheck`. Expected: pass.
- [ ] **Step 5:** Commit `"Add the server's file, preset and browser session modules"`.

### Task 9: Tools and the server entry

**Files:**
- Create: `mcp/src/tools.ts`, `mcp/src/tools.test.ts`, `mcp/src/index.ts`
- Modify: `README.md` (new section "Agent access (MCP server)": what it does, `npm run build`, `npm --prefix mcp install`, the registration command `claude mcp add --scope user glass-studio -- node <absolute repo path>/mcp/src/index.ts`, the three env vars, the five tools in one line each, the link format, the preset folder), root `package.json` (script `"mcp": "node mcp/src/index.ts"`)

**Interfaces:**
- Consumes: Task 8 modules; `GlassStudioApi` (Task 6).
- Produces: `registerTools(server: McpServer, deps: { cfg; session: Pick<Session, 'run' | 'staleNote'> })` and five tools. The request schema (zod) mirrors `DesignRequest`; `changes` is `z.record(z.string(), z.unknown())`.
  1. `glass_options` `{}` → one text block: build id, formats, grounds, lights, scenes, starter names, saved names (and skipped files), the guide.
  2. `glass_render` `{ designs: DesignRequest[] (1–6), outputDir?: string, fileType?: 'png'|'webp'|'jpeg', preview?: 'none'|'small'|'normal' (default 'normal') }` → per design, in order: a text block (`path`, `WxH`, bytes, `link`, notes) then, unless `none`, an `image` block (`image/jpeg`). A design that fails gives a text block `Design N failed: <message>` and the rest continue. `isError: true` only when every design failed.
  3. `glass_render_video` `{ design: DesignRequest, outputDir?: string, preview? }` → text (`path`, size, seconds, frames, bytes, link, notes, notices) plus one preview image.
  4. `glass_link` `{ design?: DesignRequest, link?: string }`: exactly one must be given (else an error result). `design` → the link as text. `link` → the design JSON as text (pretty-printed).
  5. `glass_presets` `{ action: 'list' | 'get' | 'save', name?: string, design?: DesignRequest, overwrite?: boolean }`: `list` → names and skipped files; `get` → the preset's normalised JSON (through `resolve({ start: { preset: name } })`); `save` → resolves `design`, sets `state.name = name`, `savePreset`, returns path and link.
  - Every result gets the `staleNote()` line appended when it is not null. Errors from the page become `isError: true` text results with the message only, no stack.
  - Tool descriptions say, in a sentence each: start with `glass_options`; pass a previous result's link as `start.link` to tweak it; files are written to disk and only a preview comes back.
- `index.ts`: builds `cfg`, `Session`, `McpServer({ name: 'glass-studio', version: '1.0.0' })`, registers tools, connects `StdioServerTransport`. Calls `session.close()` then exits on `SIGINT`, `SIGTERM`, `process.stdin` `end`/`close`, and transport close. Writes nothing to stdout except protocol messages (logs go to stderr).

- [ ] **Step 1: Failing tests** (`tools.test.ts`; a fake `session.run` whose page is a stub answering `evaluate` with canned `GlassStudioApi` results; call handlers through an in-memory client/server pair from the SDK, or directly if the SDK offers no such pair):
  - `glass_render` with three designs where the second throws `'No preset named "X".'` → three text blocks in order, the second starting `Design 2 failed:`, two image blocks, two files on disk in a temp `outputDir`, `isError` not true.
  - seven designs → schema error result, `session.run` never called.
  - text blocks never contain the canned full-size base64 string.
  - `glass_link` with both or neither argument → error result.
  - `glass_presets` save twice without overwrite → second is an error result with the "already exists" message.
  - a stale note, when the fake returns one, is the last line of the text.
- [ ] **Step 2:** `npm --prefix mcp test`. Expected: FAIL.
- [ ] **Step 3:** Implement `tools.ts` and `index.ts`; write the README section.
- [ ] **Step 4:** `npm --prefix mcp test && npm --prefix mcp run typecheck`. Expected: pass. Then smoke: `printf '%s\n' '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"t","version":"0"}}}' | node mcp/src/index.ts`. Expected: one JSON line on stdout with `"serverInfo":{"name":"glass-studio"`, process exits when stdin ends, nothing else on stdout. (If the SDK rejects that protocol version, use the version its error names.)
- [ ] **Step 5:** Commit `"Add the Glass Studio MCP tools and server entry"`.

### Task 10: End-to-end acceptance

**Files:**
- Create: `mcp/scripts/acceptance.ts`; add script `"acceptance": "node scripts/acceptance.ts"` to `mcp/package.json`
- Modify: `README.md` (one line: how to run it)

**Interfaces:**
- Consumes: everything. Drives the real server over stdio with the SDK's client (`@modelcontextprotocol/client`, added as a devDependency of `mcp/`) and a second Playwright Chrome (same `CHROME_LAUNCH`) for the site side, pointed at `serveDist`'s `index.html` with `GLASS_STUDIO_SITE_URL` set to that local URL. Uses temp folders for output and presets.

The script runs these checks, prints one `PASS`/`FAIL` line each, and exits non-zero on any failure:

1. `glass_options` lists 6 formats and the 8 starter names.
2. **Same picture as the site.** For each starter: get its link (`glass_link`), render it through `glass_render` (`fileType: 'png'`); in the site page open the link, click the image export button in "Crop & export", capture the download; the two files are byte-identical.
3. **Link round trip.** `glass_link` on the rendered link returns JSON; rendering `{ start: { state: thatJson } }` gives a file byte-identical to check 2's.
4. **Site to server.** On the site, load a starter, press `Copy link` (read the clipboard with granted permission, or call the same code through `studio`), render that link through the server; identical to the site's export.
5. **Presets.** `glass_presets save` then find `<slug>.json`; feed that file to the site's "Import JSON…" file chooser; `studio.snapshot()` equals the saved design, ids aside. Write a site "Export current as JSON" download into the preset folder; `glass_presets list` names it and `glass_render` from it succeeds.
6. **Six at once.** Six different looks in one call → six files, six image blocks, each preview's longest side 768; total text in the result under 6000 characters.
7. **Video.** `glass_render_video` for the hero starter → the file starts with an `ftyp` box, is over 100 kB, the result reports 1920×1080 and 8 s; if `ffprobe` is on the PATH, codec `h264`, 240 frames.
8. **Previous design.** Checks (a)–(c) of Task 7 Step 5, automated.
9. **No leftovers.** Record the server's Chrome PID (child processes of the server PID), kill the server with SIGTERM mid-video-render, wait 3 s; no process with that PID remains. Repeat by closing stdin instead.
10. **Baseline.** The eight baseline still hashes, computed the way the earlier plan's ledger did (see `git log` for commit `f4c0c8a` and the motion-video plan), are unchanged. If the hashing method cannot be recovered, substitute: check 2's site exports are byte-identical to exports made from `main`'s build of the site for the same starters.

- [ ] **Step 1:** Write the script.
- [ ] **Step 2:** `npm run build && npm --prefix mcp run acceptance`. Expected: ten `PASS` lines, exit 0.
- [ ] **Step 3:** For any `FAIL`, find the cause in the code (superpowers:systematic-debugging), fix it with a failing unit test first where one can express it, and re-run until all pass. A failure of check 2 means the render page and the site export differ: fix the render page, never the comparison.
- [ ] **Step 4:** `npm test && npm run typecheck && npm --prefix mcp test && npm --prefix mcp run typecheck`. Expected: all pass.
- [ ] **Step 5:** Commit `"Add the end-to-end acceptance script for the MCP server"`.
