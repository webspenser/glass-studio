# Glass Studio MCP server: design

Date: 2026-12-20
Status: awaiting approval

## Intent and why

Andrew wants to make Glass Studio images from inside an agent session
(Claude Code and similar) instead of only by hand in the browser. Three
uses, in his words and order:

1. **Design together.** He is mid-session with an agent that already has
   the context (a blog post, a campaign, a brand). The agent builds a
   matching graphic, shows it to him, and he asks for tweaks.
2. **Hand off to the site.** The agent starts a design and gives him a
   link. He opens Glass Studio, sees that design, and adjusts it by hand.
   Or the agent saves a preset and he tweaks that preset on the site.
3. **On demand, a handful at a time.** Once a design is settled, or the
   ask is simple ("an Instagram cover", "something with abstract shapes",
   "create 3 images for me"), the agent just makes them. A handful per
   request, not twenty.

The point is that the agent and the site are two ways into the same
designs. Whatever the agent makes must be openable on the site, and
whatever he makes on the site must be usable by the agent.

## Goals

- An agent can render a Glass Studio still (PNG, WebP, JPEG) or an MP4
  loop to a file on Andrew's Mac, from a short description of the design.
- The agent sees what it rendered (a small preview comes back in the tool
  result), so it can judge and adjust without Andrew describing the
  picture.
- Every render comes back with a link that opens the same design on the
  live site. A link copied from the site can be given to the agent as a
  starting point. ("Links both ways.")
- A preset folder on disk that the agent can list, read and save into,
  using the same JSON the site already exports and imports.
- Up to six designs in one request.
- A render made through the server is the same picture the site would
  export for that design.

## Non-goals

- A hosted server. Rendering runs on Andrew's Mac. (See Approaches.)
- A chat or agent panel inside the Glass Studio site.
- A shared cloud preset library. Possible later (Worker plus KV); nothing
  here should block it, nothing here builds it.
- Large batches. Six designs per call is the ceiling.
- New looks, shapes or renderer features. The server exposes what the
  studio can already do.
- Running on machines without Google Chrome installed.

## Anti-goals

These would make it a failure even if it technically works:

- The server's output differing from the site's export for the same
  design. One renderer, one export path, no second implementation.
- Megabytes of image data landing in the agent's context. Full files go
  to disk; only a small preview goes back.
- Chrome processes left running after the agent session ends.
- Links that stop opening after the app gains or renames a setting.
- A second copy of the looks, formats, presets or format-picking logic
  that drifts from the app. (Setting ranges are the one accepted
  exception; see Settings guide.)
- Silently overwriting an existing image or preset.

## Constraints

- The renderer is WebGL2 in a browser and video export uses the
  browser's H.264 encoder. There is no Node renderer and none is wanted.
- Cloudflare's hosted browsers were checked on 2026-12-20: standard
  sessions return no WebGL context; "lab" sessions render in software,
  are marked experimental and not for production. That is why rendering
  is local.
- Environment: macOS, Node 22, Google Chrome installed at the standard
  path. The site is a static Vite build (`dist/`), `base: './'`.
- Measured on this Mac (M1 Max): an 8 s 1920×1080 loop takes about 17 to
  20 s to render and encode. Stills take a second or two.
- Half-float render targets and H.264 encoding were verified in the
  Playwright-driven Chrome 159 used for earlier checks. They have **not**
  been verified in the installed Chrome running headless under this
  server. The plan's first task must verify both (see Acceptance) before
  anything else is built on them. If the check fails, the allowed
  fallbacks, in order, are: (1) Chrome launch flags (GPU and ANGLE
  backend selection, the newer headless mode); (2) a normal Chrome window
  started hidden or off-screen, still owned and closed by the server. If
  neither gives hardware WebGL2, half-float targets and H.264, stop and
  bring it back to Andrew: software rendering and a different browser are
  not acceptable substitutes, because they break the "same picture as
  the site" goal and the video timing.
- `normalizeState` in `src/state.ts` is the one gate every design passes
  through, whatever its source.
- The site stores presets and the last session in the browser's
  localStorage. The server cannot read that. The folder and the links are
  the bridge.
- Project rules: commit only when asked; branch before working if on
  `main`; docs and code comments in plain prose.

## Approaches

**1. Local server that drives headless Chrome (picked).** A small MCP
server in this repo, started by the agent client on Andrew's Mac. It
serves the repo's own built copy of the app from a local port, opens it
in headless Chrome, and calls the app's real renderer and export code.
Files are written locally. Links point at the live site.
Trade-offs: needs Chrome and a built `dist/`; only works on a machine set
up for it. In return it uses the real GPU, the real encoder, costs
nothing to run, and is exactly the code the site runs.

**2. Hosted on Cloudflare Workers with Cloudflare's browser.** A remote
MCP server that renders in Browser Run. Works from any machine and any
client with no setup. Rejected for now: no WebGL in standard sessions,
software-only and experimental in lab sessions, video encoding there
undocumented, free plan capped at ten browser-minutes a day, and files
would land in cloud storage rather than in the project he is working in.

**3. Hosted server, local rendering.** A Worker holds presets and
coordinates; rendering still happens in a browser on the Mac. Rejected:
a hosted server cannot start Chrome on his machine, so a local piece is
needed anyway, and the hosted half then adds accounts and storage for no
gain while there is one user. The useful part of this idea, a shared
preset library, stays open as a later addition.

Andrew chose approach 1: "Alright, let's go with local."

## What Andrew decided

- An MCP server, not an agent interface inside the site.
- The three uses above.
- "Links both ways plus the preset folder."
- Local rendering.

Everything below this line is my proposal for how to do that. Each item
is marked as my call; none of it has been agreed yet.

## Design (my calls)

### Shape of the thing

```
agent client ──stdio──> mcp server (Node) ──> headless Chrome
                          │                      │ loads
                          │                      v
                          │               http://127.0.0.1:<port>/render.html
                          │               (repo's dist/, served by the server)
                          v
                  files on disk: images, videos, preset folder
```

- The server lives in `mcp/` in this repo with its own `package.json`, so
  the site's dependencies stay as they are. It uses the official MCP
  TypeScript SDK over stdio and `playwright-core` with the installed
  Chrome (`channel: 'chrome'`, headless). `playwright-core` does not
  download a browser.
- It is registered once at user scope (`claude mcp add --scope user …`)
  so it is available in every project, which is what use 1 needs.
- It serves `dist/` on `127.0.0.1` at a random free port. Nothing is
  exposed beyond the machine.
- Chrome starts on the first call that needs it and is kept warm. Calls
  that need the page run one at a time. Chrome closes after five idle
  minutes and whenever the server exits (stdin closed, SIGINT, SIGTERM).
- If Chrome or `dist/` is missing, the tool result says so in one plain
  sentence with the fix ("run `npm run build` in …").

### A render page in the app

A second page, `render.html`, built by the same Vite build. It has no
panel and no canvas on screen. It creates the same `Renderer` and exposes
one object on `window` that the server calls. It reuses `exportImage`,
`exportVideo`, `resolveFrame`, `normalizeState`, `applyLook`,
`starterPresets`, `FORMATS` and the look tables directly. It must not
read or write localStorage.

This page ships with the site as a side effect of sharing the build. That
is harmless: it is a static page that does nothing until called.

Why a page and not scripting the real UI: the panel can change freely
without breaking the server, and nothing on the page depends on Tweakpane
or on a saved session.

### Design requests

The agent never has to write a whole design. It sends a **design
request**:

- `start`: where to begin. One of: a saved preset name, a starter preset
  name, a link, a look (`ground` + `light` + `scene`, the same three
  choices as Quick looks), or a full design JSON. Default: the first
  starter preset.
- `format`: one of the named formats (`post`, `banner`, `hero`, `cover`,
  `story`, `og`), or a custom width and height.
- `changes`: only the settings to change, in the same nested shape as the
  design JSON (`glass.slatWidth`, `post.grain`, …). Objects merge.
  `shapes`, when given, replaces the whole list.
- `name`: optional name for the design, used in file names.

One pure function turns a request into a full design: apply the start,
then the format (crop ratio and width), then the look if one was given (scene shapes depend on
the crop), then the changes, then `normalizeState`. It lives in `src/`,
has no DOM dependency, and has unit tests.

Picking a format today happens inside the panel's change handler and the
app's crop enforcement, which need the page. That logic is pulled out
into one pure function that both the panel and the resolver call, so
there is one implementation. The panel's behaviour must not change.

Unknown setting names and wrong types are rejected with a message naming
the setting. They are not dropped silently, because an agent that
misspells a setting should learn that at once rather than wonder why the
picture did not change. Numbers outside a setting's range are clamped and
the result says so.

For "make me three", the agent sends three requests that differ (look,
colours, moment in the loop, shape layout). The server does not invent
variations itself.

### Settings guide

The agent needs to know what settings exist and what they mean. One table
in `src/` lists each setting the agent may change: its path, a one-line
meaning, type, and range or allowed values. That table drives both the
guide the agent reads and the checking described above, so the two cannot
disagree. A test fails if a field in `defaultState()` is missing from the
table (or from an explicit "not offered to agents" list).

The ranges in this table are written by hand from the panel's sliders.
The panel keeps its own ranges; rewiring roughly a hundred panel controls
to read from the table is out of scope here because of the regression
risk to the panel. The cost is that a range could drift between the two.
The harm is small (an agent could set a value a slider cannot reach, or
the reverse) and `normalizeState` still guards what must be guarded.
Moving the panel onto the table is a reasonable later clean-up.

Not offered to agents: `version`, shape `id` and `motionKey` (assigned
by the app), `crop.visible`, `export.filePattern` (file names are the
server's job), and `export.width` and the crop rectangle when a named
format is given (the format sets them).

### Tools

Five tools. Names are the builder's to settle; behaviour is not.

1. **Options.** Returns the grounds, lights, scenes, formats, starter
   preset names, saved preset names, and the settings guide. Text only.
2. **Render images.** Takes one to six design requests, plus optional
   output folder, file type, and preview size. For each: writes the
   full-size file, and returns its path, pixel size, byte size, a link,
   any notes (clamped values), and a preview image. A failure in one
   design is reported for that design and does not stop the others.
3. **Render video.** Takes one design request. Writes an MP4 loop and
   returns path, size, duration, the same notices the site shows after
   saving a video, a link, and one preview frame. If the design has
   motion off, it is turned on with default motion settings and the
   result says so. One video per call, because each takes around twenty
   seconds.
4. **Link.** Two directions: design request in, link out (no render);
   link in, full design JSON out.
5. **Presets.** List the folder, get one preset's design JSON, or save a
   design request as a named preset. Saving over an existing name needs
   an explicit overwrite flag. No delete: he can delete files himself.

The tweak loop for use 1: each render result carries a link, and the next
request can use that link as its `start` with a few `changes`. The link
is the handle for "that last one, but warmer".

### Previews

A JPEG scaled so its longest side is 768 px, made in the page from the
same render, returned as an MCP image block. Options: `none`, `small`
(384), `normal` (768). Full-size bytes are never returned in the tool
result; the result names the file path instead.

### Links

`https://glass-studio.webspenser.workers.dev/#d=1.<payload>`

- The payload is the full design JSON, compressed with deflate
  (`CompressionStream`, in browsers and in Node 22) and base64url
  encoded. The `1.` is a format version.
- It rides in the URL hash, so the design is never sent to any server
  and never appears in logs.
- On open, the site decodes it, passes it through `normalizeState`, loads
  it as the current design, and removes the hash from the address bar. A
  link that cannot be read shows the usual error banner and the site
  starts normally.
- Opening a link must not lose work. The site autosaves the current
  design as the "last session", and that may be the only copy of
  something unsaved. Before a link's design is loaded, the session it
  replaces is kept in its own storage slot, and the site shows a notice:
  "Opened a design from a link" with a "Go back to my previous design"
  action. The slot holds one design and is replaced the next time a link
  is opened. No confirmation dialog: the link opens straight away.
- The same path runs when a link is pasted into a tab that already has
  the site open (the hash changes without a reload).
- Because the payload is a whole design and `normalizeState` already
  fills in anything missing, links made today keep opening after the app
  gains settings. Renaming or removing a setting in future needs a
  migration in `normalizeState`, as it already does for saved presets.
- The site gains a "Copy link" button beside the JSON export buttons.
- Link contents are untrusted data everywhere: nothing but
  `normalizeState` output is ever used from one.
- The site address comes from an environment variable with the live site
  as the default, so links can point at a local dev server when testing.

One encode and one decode function, in `src/`, used by the site, the
render page and the server alike, with a round-trip test.

### Preset folder

- Default `~/Documents/Glass Studio/presets`, changeable by environment
  variable. Created on first save.
- One preset per file, `<slug>.json`, holding one design: byte for byte
  what the site's "Export current as JSON" produces. Files exported from
  the site can be dropped into the folder. Files in the folder open on
  the site through "Import JSON…" or through a link.
- A file holding a list of designs (the site's "Export all saved") is
  read as several presets.
- Every file is passed through `normalizeState` on read. A file that is
  not valid JSON is skipped and named in the listing.

### Output files

- Default `~/Pictures/Glass Studio`, changeable by environment variable.
  Each call may give its own output folder (absolute path), so the agent
  can put an image straight into the project it is working in.
- Names come from the app's `buildFileName`, so they match what the site
  would have called the file. If the name is taken, a counter is added.
  Nothing is overwritten.
- Only image, video and preset files are written, and only with names the
  server builds itself.

### Keeping the server and the site the same

The server renders from the repo's `dist/`, the site from whatever was
last deployed. They match when both come from the same commit. The build
stamps `dist/` with the commit it came from, the options tool reports
it, and the server warns in its results when `src/` is newer than
`dist/`.

## Acceptance

- In headless installed Chrome on this Mac, the render page reports
  WebGL2 with half-float targets and can encode H.264. Checked first.
- For each starter preset, a PNG rendered through the server is
  byte-identical to the PNG the site's own export produces in the same
  Chrome.
- A link made by the server opens on the site as that design; rendering
  the design read back from the link gives the same PNG. A link copied
  from the site renders through the server to the site's own export.
- Opening a link over unsaved work, then choosing "Go back to my
  previous design", restores that work exactly.
- The format picker in the panel behaves as before the shared function
  was pulled out.
- A preset saved by the server imports on the site; a JSON exported from
  the site and dropped in the folder is listed and renders.
- Six designs in one call come back as six files and six previews.
- A video call returns a playable H.264 MP4 of the right size and length.
- After the agent client quits, no Chrome process started by the server
  remains.
- Existing tests still pass and the eight baseline still hashes are
  unchanged.

## Left to the builder

- Tool names and exact parameter names.
- How bytes travel from the page to Node (base64 through evaluate, a
  download, or chunks), provided large videos work.
- Whether the request resolver runs in the page or is also bundled for
  Node, provided there is one implementation.
- How the server is built and started (compiled JavaScript or run from
  TypeScript), and the exact registration command, documented in the
  README.
- The mechanism for the build stamp and the staleness warning.
- Whether long video renders send progress notifications.
- Test layout. Unit tests for the resolver, link codec, settings table
  and file naming are expected; the Chrome checks may be a separate
  script that is skipped where Chrome is absent.
