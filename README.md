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

The live site is https://glass-studio.webspenser.workers.dev. It is a static-assets-only Worker configured in `wrangler.jsonc`, with no server code.

**Automatic deploys.** Every push to `main` runs `.github/workflows/deploy.yml`, which installs dependencies, type-checks and builds, then deploys with `wrangler deploy`. A type error stops the deploy. You can also start it by hand from the repo's **Actions** tab (**Run workflow**). It needs:

- repository secret `CLOUDFLARE_API_TOKEN`: a Cloudflare API token made from the **Edit Cloudflare Workers** template;
- repository variable `CLOUDFLARE_ACCOUNT_ID`: the Webspenser account ID (already set).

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

- **Background fill**: solid, linear gradient (angle) or radial gradient (centre and radius). Gradient positions are relative to the crop, so the framing stays the same when you move or resize the crop. Colours blend in sRGB, the way design tools do.
- **Shapes**: add as many as you need, up to 16 circles and bars, with **+ Circle** / **+ Bar**. Click a shape on the canvas or pick it from **selected** to edit it. **Bring forward** / **Send backward** change the stacking order.
- **Shape fill**: solid, linear gradient (angle in the shape's own frame) or **core glow**. Core glow uses the edge colour at the outline and blends to the centre colour along the middle, which gives a hot-core light bar look.
- **Reed shape** (Glass → Optics): the reed's cross-section, as a superellipse. 2 is a semicircle (the classic reed), 1 is a pointed ridge, and values above 2 flatten the top and push the curvature into tight shoulders near the edges. Tight shoulders turn environment reflections into thin, sharp specular lines; around 2.5–3 gives that while keeping the strong lens effect in the middle. Use **env rotation** to choose which shoulder catches the light.
- **Reed shading** (Glass → Surface): darkens the side of each reed that faces away from the key light (**light angle**). It isn't physically correct, but it is how fluted glass usually looks in product photography. Set it to 0 for neutral glass.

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

The file name comes from **file pattern**. The tokens are `{preset}`, `{ratio}`, `{w}`, `{h}`, `{format}`, `{date}` and `{time}`. The default `{preset}_{ratio}_{w}x{h}` produces, for example, `deep-cove-and-lumen-circle_16x9_3840x2160.png`.

## Presets

- **Save preset** stores the whole state under its **name** in `localStorage`. **Load** lists starter presets and saved presets together.
- **Export current as JSON** or **Export all saved as JSON** downloads presets as a file. **Import JSON…** accepts one preset or an array of presets.
- **Randomize** picks brand colours, shapes and glass settings within tasteful ranges. It keeps your crop and export settings.
- Your last session is auto-saved and restored on reload.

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

- **New shape type.** Add an SDF and a branch in `shapeSDF()` in `src/shaders/background.frag.glsl`. Add an id to `SHAPE_IDS` in `src/renderer/Renderer.ts` and to `ShapeType` in `src/state.ts`. Add hit-testing in `App.hitTest()` (`src/app.ts`) and the type option in `src/ui/panel.ts`. Shape parameters travel through four `vec4` uniform arrays (`uShapeA`–`uShapeD`), so use a spare component or add an array.
- **New glass profile.** For new cross-sections, first try the superellipse (`reedHeight()` / `reedNormalX()`). Otherwise add a branch to `profileNormalX()` (surface slope across the bar) and `profilePath()` (glass thickness) in `src/shaders/slats.glsl`. Add an id to `PROFILE_IDS` in `Renderer.ts` and to `GlassProfile` in `state.ts`, and add the panel option. The caustic model in `background.frag` treats non-flat profiles as cylindrical lenses.
- **Tuning against a reference image.** The "Deep Cove + Lumen diagonal banner" preset was tuned against a reference banner. The setting that matters most is **gap to background**: the further the glass sits from the shapes, the more each convex reed squeezes and flips what is behind it. Past the reed's focal length the image inverts, which turns a diagonal bar into steep streaks that lean the opposite way.
- **New setting.** Add it to `StudioState` and `defaultState()`. Then bind it in `panel.ts` and pass it as a uniform in `Renderer.ts`. Presets, JSON import/export and randomize pick it up automatically, and older presets fall back to the default value.

## Project layout

```
index.html               canvas, overlay (crop + selection), panel container
src/main.ts              boot
src/app.ts               state owner, viewport, render scheduling, pointer/crop interaction
src/state.ts             StudioState type, defaults, normalisation (= preset format)
src/presets.ts           starter presets, localStorage, JSON import/export, randomize
src/brandTokens.ts       brand hex values
src/export.ts            output size, file naming, encode + download
src/hdr.ts               Radiance .hdr loader
src/ui/panel.ts          Tweakpane controls
src/renderer/Renderer.ts passes, uniforms, tiled export
src/renderer/gl.ts       WebGL2 helpers
src/shaders/*.glsl       common, slats, env, background, glass, final
```
