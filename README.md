# Fluted Glass Studio

A browser-based WebGL2 image generator for brand imagery. It renders vertical glass slats (reeded or fluted glass) in front of simple shapes and exports cropped images at exact resolutions. It is a static single-page app with no backend.

Stack: Vite, TypeScript, raw WebGL2 with hand-written GLSL, and [Tweakpane](https://tweakpane.github.io/docs/) for the controls.

## Run

```bash
npm install
npm run dev        # http://localhost:5173
```

## Build and deploy

```bash
npm run build      # type-checks, then outputs a static site to dist/
npm run preview    # serves dist/ locally to check the build
```

`dist/` is a plain static folder, and asset paths are relative (`base: './'`), so it works from any host or sub-path: Netlify, Vercel, Cloudflare Pages, GitHub Pages, S3 + CloudFront, or a plain web server. It needs no server-side code.

### Cloudflare Workers (current deployment)

The live site is https://glass-studio.webspenser.com, configured in `wrangler.jsonc` as a custom domain; the older address, https://glass-studio.webspenser.workers.dev, still works. The site itself is static files. A small Worker (`worker/`) answers only the hosted MCP server's paths; see [Hosted MCP server](#hosted-mcp-server).

**Automatic deploys** are set up in the Cloudflare dashboard, not in this repo: connect the GitHub repository to the `glass-studio` Worker (Workers & Pages → glass-studio → Settings → Builds), with build command `npm ci && npm --prefix worker ci && npm run build` and deploy command `npx wrangler deploy`. Every push to `main` then builds and deploys. A type error stops the build.

**Manual deploy** from your machine:

```bash
npx wrangler login   # once
npm run deploy       # builds, then runs wrangler deploy
```

The app requires WebGL2, which every current desktop browser has. WebP export needs Chromium or Firefox, because Safari cannot encode WebP. On Safari, use PNG or JPEG.

## Using it

| Action | How |
| --- | --- |
| Move a shape | Drag it on the canvas, or use the arrow keys (Shift = 10 units). Hold Shift while dragging to snap to the crop centre. |
| Pan / zoom | Drag empty canvas or hold Space and drag. Use the mouse wheel to zoom. Press **F** to zoom to the crop. |
| Delete a shape | Select it, then press Delete or Backspace, or use the panel button. |
| Crop | Drag the crop border or its label to move it. Drag a corner to resize it; the aspect ratio stays locked. |
| Export | **Crop & export → Export image**. |

### Backgrounds and shapes

- **Background fill**: solid, linear gradient (angle), radial gradient (centre and radius) or **ambient**. Ambient is a base colour with two wide soft glows, one upper left and one lower right. Gradient positions are relative to the crop, so the framing stays the same when you move or resize the crop. Colours blend in sRGB, the way design tools do.
- **Shapes**: add up to 16 with **+ Circle**, **+ Bar** or **+ Bar rows**. Bar rows is one shape that draws a block of staggered rows of bars (row count, bar length, gap and stagger). Shapes also blend in sRGB, so opacity and soft edges give the colours you would get in a design tool. Click a shape on the canvas or pick it from **selected** to edit it. **Bring forward** / **Send backward** change the stacking order.
- **Shape fill**: solid, linear gradient (angle in the shape's own frame) or **core glow**. Core glow uses the edge colour at the outline and the centre colour along the middle, which gives a hot-core light bar look. **Core size** sets how wide the hot core is.
- **Reed shape** (Glass → Optics): the reed's cross-section, as a superellipse. 2 is a semicircle (the classic reed), 1 is a pointed ridge, and values above 2 flatten the top and push the curvature into tight shoulders near the edges. Tight shoulders turn environment reflections into thin, sharp specular lines; around 2.5–3 gives that while keeping the strong lens effect in the middle. Use **env rotation** to choose which shoulder catches the light.
- **Reed shading** (Glass → Surface): darkens the side of each reed that faces away from the key light (**light angle**). It isn't physically correct, but it is how fluted glass usually looks in product photography. Set it to 0 for neutral glass.

- **Highlight stripe** (Glass → Highlight & seam): a thin bright line at a fixed place on every reed. Its brightness follows the scene straight behind it, not the refracted image, so it redraws the true outline of a bright shape across the reeds. It isn't physical; it is the look of the earlier Webspenser studio.
- **Seam** (same folder): darkens the outer edge of every reed, like a groove between reeds. Dark grounds take about 0.5, light grounds about 0.15.
- **Width % of crop** (Glass): the slat width as a share of the crop width. The earlier studio used 2.2%, which the **Studio flute width** button sets.

### Quick looks

**Quick look** rebuilds the scene from three choices, sized to the current crop:

- **Ground**: Deep Cove, Sandrift paper, White or Eucalyptus night (an ambient background).
- **Behind the glass**: Beam (a diagonal light bar), Orb (a glowing circle with a faint beam) or Bars (rows of bars with a beam).
- **Light colour**: Lumen, Eucalyptus, Sandrift or Cool white (a halo colour and a core colour).

**Apply look** replaces the background, the shapes and the glass finish. It keeps the crop, the export settings and the slat width. Grounds, lights and scenes live in `src/looks.ts`; add an entry there and it appears in the panel.

### Motion and video

**Motion** (its own folder) makes the scene drift: the beam slides sideways, the orb wanders, bar rows slide in alternate directions, and the two glows of an ambient background move. The glass, the crop and the colours stay put. Tick **hold still** on a shape to keep that one fixed. Each shape keeps its own motion when other shapes are deleted or reordered.

- **amount** scales how far things travel (0 to 2). At 1 the peak speeds match the earlier Webspenser studio.
- **loop length** is 4, 6, 8 or 12 seconds. Every movement completes whole cycles in that time, so the last frame leads straight back into the first.
- **Play / Pause** runs the preview at preview quality. Pausing refines the frame. With the system set to reduce motion, the preview starts paused.
- **New moment** jumps to a random point of a freshly shuffled loop. The paused moment is what **Export image** saves, so a still and a video of the same preset match.
- **animate grain** gives every frame new grain. Off, the grain is fixed like dust on the glass.

**Save video (MP4)** (Crop & export, shown while motion is on) renders the loop frame by frame at the export size and encodes H.264 at 30 frames per second. Odd sizes are rounded down to even. Transparent backgrounds are flattened onto the background colour.

- **web** is for hero backgrounds. The five look presets at 1920 × 1080, 8 s, measured 0.7 to 2.2 MB. Compression softens the grain to about three quarters of the still's.
- **high** is for uploads that a platform will re-encode. The banner preset measured 4.3 MB, with the grain within a tenth of the still's.

Rendering an 8 s loop at 1920 × 1080 with 2× supersampling took 17 to 20 seconds on an Apple-silicon Mac in Chrome. Colour matches the still to within 1 level in 255 on flat areas. The video uses one keyframe per loop, so it loops cleanly but scrubs slowly in an editor.

Video needs a browser with a built-in H.264 encoder (WebCodecs): current Chrome, Edge or Safari. Where there is none, or the size is too large for the encoder, Save video says so before rendering anything. All figures here were measured in Chrome. After saving, the app says so when the browser's encoder could not hold a constant quality (the grain may then fade in at the start of each loop), when it did not tag the colours as BT.709, or when a web-quality file is over 5 MB. The encoder library (Mediabunny) loads only when you save a video. Tuning lives in `src/motion.ts` (`AMPLITUDE`) and `src/video.ts` (`VIDEO_QUANTIZER`).

Units are scene units, which equal CSS pixels at 100% zoom. Every size (slat width, blur, glow, grain) is stored in scene units. Export maps the crop rectangle onto the output pixels, so a 1080 export and a 4K export of the same crop look identical. The 4K one simply has more detail.

### Quality modes

- **Preview.** While you drag a slider, shape, crop or the view, the app renders with 6 samples per pixel and a half-resolution background.
- **Full.** About 200 ms after you release, it re-renders with 20 samples per pixel.
- **Export.** The export renders offscreen in tiles with 32 samples per pixel. It supersamples 1–4× (each sub-sample is tone-mapped before averaging) and then encodes. It does not upscale a screenshot. Tiling keeps GPU memory bounded, so 4K and 8K exports work on laptops.

Rendering happens only on demand: when nothing changes, nothing is drawn.

### Export formats

| Format | Alpha | Notes |
| --- | --- | --- |
| PNG | yes | Lossless. If **Background → transparent** is on, the glass keeps a faint haze and reflections in the alpha channel. |
| WebP | yes | Has a quality slider. |
| JPEG | no | Flattened onto the background colour. Has a quality slider. |

**Format** (Crop & export) picks a named output: LinkedIn post 1200 × 1200, LinkedIn banner 1584 × 396, Web hero 1920 × 1080, Cover art 2550 × 1650, Story 1080 × 1920 or Link preview 1200 × 630. It sets the crop ratio and the output width in one step. To add one, edit `FORMATS` in `src/state.ts`.

The file name comes from **file pattern**. The tokens are `{preset}`, `{target}`, `{ratio}`, `{w}`, `{h}`, `{format}`, `{date}` and `{time}`. `{target}` is the named format (`post`, `banner`, `hero`, `cover`, `story`, `og`), or the ratio when none is chosen. The default `webspenser-glass-{target}-{preset}` produces, for example, `webspenser-glass-hero-sandrift-paper-and-eucalyptus-beam.png`.

## Presets

- **Save preset** stores the whole state under its **name** in `localStorage`. **Load** lists starter presets and saved presets together.
- **Export current as JSON** or **Export all saved as JSON** downloads presets as a file. **Import JSON…** accepts one preset or an array of presets.
- **Randomize** picks brand colours, shapes and glass settings within tasteful ranges. It keeps your crop and export settings.
- Your last session is auto-saved and restored on reload.
- **Copy link** puts a link to the current design on the clipboard. The whole design travels in the link's `#d=…` part, which browsers never send to a server. Opening the link shows that design; the design it replaces is kept, and the notice that appears offers **Go back to my previous design**.

### Adding a starter preset (shipped with the app)

Edit `src/presets.ts` → `starterPresets()`. Copy an existing block, change `name`, and override only what you need. Anything you leave out falls back to `defaultState()` in `src/state.ts`.

```ts
const mine = defaultState();
mine.name = 'Paper + Deep Cove bar';
mine.background.color = BRAND.paper;
mine.shapes = [makeShape({ type: 'bar', color: BRAND.deepCove, width: 520, height: 110, rotation: -20 })];
Object.assign(mine.glass, { slatWidth: 48, profile: 'convex', roughness: 0.1 });
return [deepCove, eucalyptus, bars, mine];
```

A quicker way: set the scene up in the UI, click **Export current as JSON**, and paste the values in. You can also ship the JSON file and have people use **Import JSON…**.

### Brand colours

All brand hexes live in `src/brandTokens.ts`: Deep Cove (`#020A18`, `#041531`, `#051B3E`), Cove tints, Eucalyptus, Lumen (`#F4C542`, soft `#FFF1C7`), Paper, Sand, Ink and Alert red. Starter presets and **Randomize** read from that file, so update it there when the tokens change. Alert red is defined but not used in imagery.

## Agent access (MCP server)

`mcp/` holds a small [MCP](https://modelcontextprotocol.io) server that lets an agent such as Claude Code make Glass Studio images and video loops. It runs on your own machine: it opens the built app in headless Google Chrome and uses the same renderer and export code as the site, so a design rendered by an agent is the picture the site would export. Full-size files are written to disk; the agent gets back the file path, a link that opens the design on the site, and a small preview it can look at.

### Set up

```bash
npm run build               # the server renders with dist/
npm --prefix mcp install
claude mcp add --scope user glass-studio -- node /absolute/path/to/glass-studio/mcp/src/index.ts
```

It needs Node 22.18 or newer (it runs the TypeScript directly) and Google Chrome. Run `npm run build` again after changing the app; the server says so in its results when the build is older than the source. `npm --prefix mcp run check-chrome` confirms Chrome can render and encode on this machine.

Settings, as environment variables (add `--env NAME=value` before the `--` in `claude mcp add`):

| Variable | Default | What it sets |
| --- | --- | --- |
| `GLASS_STUDIO_OUTPUT_DIR` | `~/Pictures/Glass Studio` | where images and videos go when a call names no folder |
| `GLASS_STUDIO_PRESET_DIR` | `~/Documents/Glass Studio/presets` | the preset folder |
| `GLASS_STUDIO_SITE_URL` | the live site | the site that links point at |

### Tools

- `glass_options` lists formats, quick looks, starter and saved presets, and a guide to every setting.
- `glass_render` renders one to six designs as images.
- `glass_render_video` renders one design as an MP4 loop (about twenty seconds for 8 s at 1920 × 1080).
- `glass_link` makes a link from a design, or reads the design a link holds.
- `glass_presets` lists and reads presets in the preset folder; it changes nothing.
- `glass_preset_save` saves a design there under a name. It replaces an existing preset only with `overwrite`.

A design is described by a short request: where to start (a preset, a link, a quick look, or a whole design), a format, and only the settings to change. Each result carries a link; passing that link as the next request's start, with a few changes, is how an agent tweaks a design.

### Moving designs between the agent and the site

- **Links.** Every result has a link that opens the design on the site (the site must be deployed from a build that has link support; an older deployment ignores the link and opens normally). **Copy link** on the site gives a link the agent can start from.
- **Preset folder.** One design per `.json` file, the same file **Export current as JSON** writes, so exported files can be dropped into the folder and files in it open on the site with **Import JSON…**. Nothing is overwritten unless asked: images get a counter in their name, and saving over a preset needs `overwrite`.

`npm --prefix mcp run acceptance` runs the end-to-end checks (same picture as the site, links both ways, presets, video, no leftover Chrome).

## Hosted MCP server

The same tools are also served online, from the Worker that serves the site, so an agent that cannot run anything on your machine (claude.ai, MediaPlex, any client that speaks MCP over HTTP) makes the same pictures the site does. There is no second renderer: for each call a Cloudflare browser opens the site's own render page and runs the same code.

- **Address:** `https://glass-studio.webspenser.com/mcp` (Streamable HTTP)
- **Access:** an access token, sent as `Authorization: Bearer <token>`. Make and revoke tokens on the developer page, `/developer`.
- **Stills only.** Video stays with the local server above.

### Connecting

Make a token on the developer page first; it is shown once.

- **Claude Code:** `claude mcp add --transport http glass-studio-cloud https://glass-studio.webspenser.com/mcp --header "Authorization: Bearer <token>"`
- **claude.ai:** Settings → Connectors → Add custom connector. Give it the address above and the request header `Authorization: Bearer <token>`.
- **Anything else:** the address, Streamable HTTP transport, and the same header.

The developer page shows these with the right address filled in.

### Tools

- `glass_options` lists formats, quick looks, starter presets, cloud presets, and the guide to every setting.
- `glass_render` renders one to three designs. Each result has a download link for the full-size file, a link that opens the design on the site, and a small preview.
- `glass_link` makes a link from a design, or reads the design a link holds.
- `glass_presets` lists and reads presets in the cloud library; it changes nothing.
- `glass_preset_save` saves a design there under a name. It replaces an existing preset only with `overwrite`.

Design requests are the same as the local server's.

### What to expect

- **Render times.** The cloud browser has no GPU, so rendering is slow compared with your own machine: about 10 seconds for a link preview (1200 × 630), 25 for a web hero or story, 45 for cover art. Three heroes in one call take a little over a minute.
- **Same picture.** A cloud render and a render on your machine can differ by one step in a colour value in a few per cent of pixels. They are not byte-identical.
- **Files** are kept for 30 days behind an unguessable link. Anyone with the link can fetch the file; nothing else about the server is reachable without a token.
- **Limit.** Each token can render 200 designs a day (UTC). Designs that fail count.
- **Tokens** are stored only as a hash and cannot be read back. Revoking takes effect within about a minute. At most 20 tokens exist at once.
- **Cloud library.** Presets saved through `glass_preset_save`, or from the site's **Presets → Cloud library** folder, are shared between the two. The folder shows only a sign-in button until you are signed in to the developer page. Names that differ only in case or punctuation are the same preset.
- **Experimental browser.** WebGL is only available in Cloudflare's "lab" browser sessions, which Cloudflare labels experimental. If Cloudflare changes or withdraws them, `glass_render` answers `Cloud rendering is unavailable right now.` and everything else keeps working. The local server is not affected.

### Setting up Cloudflare Access (once per Worker)

The developer page and the API behind it (`/developer`, `/api/admin/*`) are protected by Cloudflare Access. The Worker checks Access's signed token on every request itself, and refuses everything until both variables below are set, so a missing or half-done setup leaves the page closed, not open.

1. In the Cloudflare dashboard open **Zero Trust → Access → Applications → Add an application → Self-hosted**.
2. Name it `Glass Studio developer`. Add two public hostnames (application domains), both on the Worker's address:
   - `glass-studio.webspenser.com` with path `developer`
   - `glass-studio.webspenser.com` with path `api/admin`

   The live site's older `workers.dev` address needs no Access application: without Access's signed token the Worker refuses those paths there.
3. Add a policy: action **Allow**, include **Emails**, your own email address. Save the application.
4. Open the application again and copy its **Application Audience (AUD) tag**. Your team domain is shown in the Zero Trust settings; it looks like `https://<team>.cloudflareaccess.com`.
5. Put both in `wrangler.jsonc` as `vars`, then deploy:

   ```jsonc
   "vars": { "ACCESS_TEAM_DOMAIN": "https://<team>.cloudflareaccess.com", "ACCESS_AUD": "<audience tag>" }
   ```

6. Open `/developer`. Cloudflare asks you to sign in, then the page says `Signed in as <your email>.`

Neither value is a secret. Do not add `/mcp` or `/files` to the Access application: agents reach those with a token or a file link, not a browser sign-in.

### Deploying

The Worker's code is in `worker/` and has its own dependencies, so a dashboard build needs both installs: set the build command to `npm ci && npm --prefix worker ci && npm run build`. `wrangler.jsonc` lists the paths the Worker answers (`run_worker_first`); every other path is served as a static file and never runs Worker code.

`npm run deploy` builds and deploys. The acceptance script under [Tests](#tests) checks a deploy.

The Worker needs a KV namespace (`KV`: tokens), an R2 bucket (`FILES`: rendered files, with a 30-day lifecycle rule), a Browser Run binding (`BROWSER`), and two Durable Objects (`COUNTER`: the daily count per token; `LIBRARY`: the cloud presets, so a preset saved a moment ago is there for the next call). Until the storage bindings exist, the server paths answer `503` and the site is unaffected.

### Tests

```bash
npm --prefix worker test        # unit tests, no network
npm --prefix worker run typecheck
GLASS_URL=https://<worker address> GLASS_TOKEN=<token> npm --prefix worker run acceptance
```

The acceptance script renders for real against a deployed Worker (about two minutes of cloud browser time) and checks the token door, the tools, the file links, the cloud library and that the site is still served.

## How the rendering works

Each frame runs these passes, all as full-screen fragment shaders:

1. **`env.frag`** runs once. It renders a procedural HDR photo-studio environment (tall strip lights plus a ceiling panel) into a mip-mapped half-float equirectangular texture. **Load .hdr environment…** replaces it with any Radiance `.hdr` file.
2. **`background.frag`** renders the layer behind the glass: the background colour, the shapes as signed distance fields (SDFs) with soft edges and Gaussian glows, and the light the glass casts onto that plane. That light is a cylindrical-lens caustic model plus soft contact shadows under the slat edges. The pass covers the view plus a margin, so refraction can see past the frame edge. It writes to a mip-mapped `RGBA16F` render target.
3. **`glass.frag`** handles the slats. For each pixel it:
   - finds the slat and face it sees (array rotation → slant shear → per-slat yaw, including the visible side face when slats are turned);
   - builds the surface normal from the profile (flat, convex or concave, plus an edge bevel);
   - refracts the view ray through the front face and the back face with Snell's law, where the back face may total-internal-reflect;
   - samples the background render target at the displaced point. Dispersion and frosting share one loop: each tap uses a different wavelength IOR and a different point on a Vogel disc, and mip LOD scales with blur radius;
   - applies Beer–Lambert absorption (tint and path length), inner edge shadows, Schlick Fresnel reflection of the environment (rougher glass reads blurrier mips), a GGX key-light highlight and bevel highlights;
   - anti-aliases face edges analytically.
4. **`final.frag`** does the supersample resolve, exposure, optional ACES, film grain in scene space and sRGB encode with dither. It writes premultiplied output to the canvas, or straight or flattened output for export.

Tone mapping defaults to **none (brand-exact)**, so a flat brand colour comes out as exactly its hex value. ACES gives a more filmic roll-off but shifts brand colours.

### Extending

- **New shape type.** Add an SDF and a branch in `shapeSDF()` in `src/shaders/background.frag.glsl`. Add an id to `SHAPE_IDS` in `src/renderer/Renderer.ts` and to `ShapeType` in `src/state.ts`. Add hit-testing in `App.hitTest()` (`src/app.ts`) and the type option in `src/ui/panel.ts`. Shape parameters travel through six `vec4` uniform arrays (`uShapeA`–`uShapeF`), so use a spare component or add an array.
- **New glass profile.** For new cross-sections, first try the superellipse (`reedHeight()` / `reedNormalX()`). Otherwise add a branch to `profileNormalX()` (surface slope across the bar) and `profilePath()` (glass thickness) in `src/shaders/slats.glsl`. Add an id to `PROFILE_IDS` in `Renderer.ts` and to `GlassProfile` in `state.ts`, and add the panel option. The caustic model in `background.frag` treats non-flat profiles as cylindrical lenses.
- **Tuning against a reference image.** The "Deep Cove + Lumen diagonal banner" preset was tuned against a banner from the earlier studio, using that tool's own settings: about 2.2× inverted magnification per reed, a highlight stripe 27% right of centre, dark seams, and a Lumen halo at about 80% over the ground with a Lumen-soft core. The setting that matters most is **gap to background**: the further the glass sits from the shapes, the more each convex reed squeezes and flips what is behind it. Past the reed's focal length the image inverts, which turns a diagonal bar into steep streaks that lean the opposite way.
- **New setting.** Add it to `StudioState` and `defaultState()`. Then bind it in `panel.ts` and pass it as a uniform in `Renderer.ts`. Presets, JSON import/export and randomize pick it up automatically, and older presets fall back to the default value.

## Project layout

```
index.html               canvas, overlay (crop + selection), panel container
render.html              no-UI page the MCP servers drive
src/main.ts              boot
src/app.ts               state owner, viewport, render scheduling, pointer/crop interaction
src/state.ts             StudioState type, defaults, normalisation (= preset format)
src/looks.ts             quick looks: grounds, light pairs, scenes, studio glass finish
src/presets.ts           starter presets, localStorage, JSON import/export, randomize
src/brandTokens.ts       brand hex values
src/export.ts            output size, file naming, encode + download
src/motion.ts            looping motion model: state + moment of the loop -> frame to draw
src/video.ts             MP4 export: frame-by-frame render, H.264 encode
src/hdr.ts               Radiance .hdr loader
src/format.ts            picking an output format (crop ratio + width)
src/link.ts              design links: encode and decode
src/linkOpen.ts          the design kept when a link replaces it
src/render.ts            entry of the render page
src/agent/               design requests, settings table and the render page's API
src/ui/panel.ts          Tweakpane controls
src/renderer/Renderer.ts passes, uniforms, tiled export
src/renderer/gl.ts       WebGL2 helpers
src/shaders/*.glsl       common, slats, env, background, glass, final
mcp/                     MCP server: tools, Chrome session, files, preset folder
worker/                  hosted MCP server: tools, cloud browser, tokens, Access check, cloud presets
shared/                  tool wording and the design input schema, shared by mcp/ and worker/
developer.html           developer settings page (tokens), served only behind Cloudflare Access
src/developer.ts         the developer page; src/developerView.ts holds its testable parts
src/cloud.ts             the studio's calls to the cloud preset library
```
