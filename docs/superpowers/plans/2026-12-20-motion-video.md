# Motion and Video Export Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add slow, seamlessly looping motion to Fluted Glass Studio, with a live preview and an MP4 export rendered frame by frame at export quality.

**Architecture:** Motion is a pure function `resolveFrame(state, phase)` that returns a displaced copy of the state plus a few extra render inputs; nothing else holds motion state. The app's render loop calls it every frame while playing, and the video exporter calls it once per frame and feeds the existing tiled export path into an in-browser H.264 encoder. The renderer gains three inputs (glow offsets, row slide, grain seed) and is otherwise unchanged.

**Tech Stack:** Vite 6, TypeScript, raw WebGL2/GLSL, Tweakpane 4, Mediabunny (new, MP4 writing through WebCodecs), Vitest (new, dev only).

**Spec:** `docs/superpowers/specs/2026-12-20-motion-video-design.md`. Read it before starting; this plan argues from it.

## Global Constraints

- Motion is off by default. With `motion.enabled === false`, every render, still export and preset must be pixel-identical to today.
- Every movement completes a whole number of cycles per loop. Output at phase 0 and phase 1 is identical.
- Frame rate is fixed at 30. Loop lengths are 4, 6, 8 or 12 seconds, default 8.
- `amount` ranges 0 to 2, default 1. There is no speed setting.
- Amplitudes are defined for an 8 s loop and scale by `duration / 8`.
- Video is MP4 with H.264 only. No audio.
- Video dimensions must be even.
- A transparent background is flattened onto the background colour for video.
- Flat brand colours in the video must be within 2 levels per channel (of 255) of the still.
- Render time limit: if one 8 s loop at 1920 by 1080 takes more than 5 minutes, stop and report. Do not cut samples or supersampling for video without saying so.
- Web quality may reduce grain. It must not reduce resolution or frame rate. High quality keeps grain exactly as in the still.
- Target for web quality: 8 s at 1920 by 1080 in about 5 MB or less.
- Mediabunny is loaded with a dynamic `import()`, not in the main bundle.
- Old preset JSON without the new fields must still load (`normalizeState`).
- Code comments, README and commit messages are plain prose. End commit messages with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`.
- For Mediabunny API details, fetch current docs: `npx ctx7@latest docs /websites/mediabunny_dev_guide "<question>"`. Do not rely on memory for option names.

## Review Focus

1. **Odd custom output size** (for example output width 1081 with a 3:2 crop): the video is saved at the nearest even size, with no error. Pinned in Task 5.
2. **Browser cannot encode H.264, or not at this size** (Cover art 2550 by 1650 on a weak encoder): a plain message that names the problem and suggests a smaller output width; nothing is rendered. Pinned in Task 5.
3. **Cancel mid-render:** the overlay closes, nothing downloads, the canvas redraws, and a second Save video works. Pinned in Task 5.
4. **Phase outside 0 to 1** (preview clock running past the end, negative values, export starting at phase 0.9): motion wraps with no jump. Pinned in Task 2.
5. **State changes while playing** (loading a preset, old JSON without `motion`, deleting the selected shape, zero shapes): playback continues or stops cleanly with no exception. Pinned in Tasks 1, 2 and 4.

---

## File Structure

| File | Responsibility |
| --- | --- |
| `src/state.ts` (modify) | `MotionSettings`, `Shape.still`, defaults |
| `src/motion.ts` (create) | Pure motion model: `resolveFrame`, amplitudes, phase offsets |
| `src/motion.test.ts` (create) | Unit tests for the motion model and state defaults |
| `src/renderer/Renderer.ts` (modify) | Accept `RenderExtras`, pass three new uniforms |
| `src/shaders/background.frag.glsl` (modify) | Glow offsets, alternating row slide |
| `src/shaders/final.frag.glsl` (modify) | Grain seed |
| `src/app.ts` (modify) | Playback clock, render through `resolveFrame`, hit test and outline on drawn positions |
| `src/export.ts` (modify) | Still export uses the moment on screen; file name extension parameter |
| `src/video.ts` (create) | Frame loop, encoder, size and capability checks |
| `src/video.test.ts` (create) | Unit tests for the pure helpers in `video.ts` |
| `src/ui/panel.ts` (modify) | Motion folder, hold still switch, Save video button, progress and cancel |
| `index.html`, `src/style.css` (modify) | Cancel button in the busy overlay |
| `README.md` (modify) | Motion and video section |

---

### Task 1: Test runner and motion state

**Files:**
- Modify: `package.json`, `src/state.ts`
- Create: `src/motion.test.ts`

**Interfaces:**
- Produces, in `src/state.ts`:

```ts
export type VideoQuality = 'web' | 'high';
export const LOOP_DURATIONS = [4, 6, 8, 12] as const;
export const VIDEO_FPS = 30;
export interface MotionSettings {
  enabled: boolean;      // default false
  amount: number;        // 0..2, default 1
  duration: number;      // seconds, one of LOOP_DURATIONS, default 8
  phase: number;         // 0..1, default 0
  seed: number;          // integer, default 1
  animateGrain: boolean; // default false
  videoQuality: VideoQuality; // default 'web'
}
// StudioState gains: motion: MotionSettings
// Shape gains: still: boolean (default false, set in makeShape)
```

- [ ] **Step 1: Add Vitest.** `npm i -D vitest`. Add script `"test": "vitest run"`. Vitest picks up the existing Vite config; no config file is needed.

- [ ] **Step 2: Write the failing tests** in `src/motion.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { defaultState, makeShape, normalizeState } from './state';

describe('motion state', () => {
  it('defaults to motion off', () => {
    const m = defaultState().motion;
    expect(m).toEqual({ enabled: false, amount: 1, duration: 8, phase: 0, seed: 1, animateGrain: false, videoQuality: 'web' });
  });
  it('shapes are not held still by default', () => {
    expect(makeShape().still).toBe(false);
  });
  it('loads an old preset that has no motion block', () => {
    const s = normalizeState({ name: 'old', shapes: [{ type: 'bar', color: '#fff' }] });
    expect(s.motion.enabled).toBe(false);
    expect(s.shapes[0].still).toBe(false);
  });
  it('keeps motion values from a preset that has them', () => {
    const s = normalizeState({ motion: { enabled: true, duration: 12 } });
    expect(s.motion.enabled).toBe(true);
    expect(s.motion.duration).toBe(12);
    expect(s.motion.amount).toBe(1);
  });
});
```

- [ ] **Step 3: Run.** `npm test`. Expected: FAIL, `motion` is undefined.

- [ ] **Step 4: Implement** the types and defaults above in `src/state.ts`. `normalizeState` merges `motion` the same way it merges `glass`.

- [ ] **Step 5: Run.** `npm test` passes; `npm run typecheck` passes.

- [ ] **Step 6: Commit.** `git add package.json package-lock.json src/state.ts src/motion.test.ts` and commit "Add motion settings to the studio state".

---

### Task 2: Motion model

**Files:**
- Create: `src/motion.ts`
- Modify: `src/motion.test.ts`

**Interfaces:**
- Consumes: `MotionSettings`, `StudioState`, `Shape` from Task 1.
- Produces, in `src/motion.ts`:

```ts
/** Extra per-frame render inputs that are not part of the saved state. */
export interface RenderExtras {
  /** Offsets of the two ambient glows, in crop heights: [x1, y1, x2, y2]. */
  glowOffsets: [number, number, number, number];
  /** Sideways slide of each shape's rows, scene units; same order as state.shapes. 0 for non-rows. */
  rowSlides: number[];
  /** Grain pattern index. 0 = the still's pattern. */
  grainSeed: number;
}
export const NO_EXTRAS: RenderExtras;            // all zeros, empty rowSlides
export const AMPLITUDE: { bar: number; circleX: number; circleY: number; rows: number; glow1: [number, number]; glow2: [number, number] };
export function phaseOffset(seed: number, index: number): number; // 0..1, deterministic
export function resolveFrame(state: StudioState, phase: number, frameIndex?: number): { state: StudioState; extras: RenderExtras };
```

**The model** (these values are the spec's starting points; Task 6 tunes them):

- `AMPLITUDE = { bar: 0.04, circleX: 0.0076, circleY: 0.0022, rows: 0.014, glow1: [0.013, 0.0056], glow2: [0.007, 0.006] }`, in crop heights `H = state.crop.h`, at amount 1 and an 8 s loop.
- Scale `k = motion.amount * motion.duration / 8`.
- Wrapped phase `p = phase - Math.floor(phase)`.
- For shape `i`: `theta = 2π (p + phaseOffset(seed, i))`.
  - `bar`: moves by `AMPLITUDE.bar * H * k * sin(theta)` along the unit vector perpendicular to its length, `(-sin r, cos r)` with `r` the rotation in radians.
  - `circle`: `x += circleX * H * k * sin(theta)`, `y += circleY * H * k * sin(2 * theta)`.
  - `rows`: position unchanged; `rowSlides[i] = rows * H * k * sin(theta)`.
  - `still: true`: unchanged, slide 0.
- Glows (only when `background.type === 'ambient'`, else zeros), using offsets `phaseOffset(seed, 1000)` and `phaseOffset(seed, 1001)`: x uses `sin(theta)`, y uses `sin(2 * theta)`, each times its amplitude and `k`. Values are in crop heights, not multiplied by `H`.
- `grainSeed = motion.animateGrain ? (frameIndex ?? Math.floor(p * motion.duration * 30)) : 0`.
- When `motion.enabled` is false: return the **same** `state` object and `NO_EXTRAS`.
- When enabled: return a shallow copy of `state` with a new `shapes` array of shallow-copied shapes. Never mutate the input.

- [ ] **Step 1: Write the failing tests.** Add to `src/motion.test.ts`. Build one fixture: `defaultState()` with `motion.enabled = true`, `crop.h = 800`, an ambient background, and shapes `[bar rotation -54.4, circle, rows, bar with still: true]`.

```ts
describe('resolveFrame', () => {
  it('returns the same state and no extras when motion is off', () => {
    const s = defaultState();
    const r = resolveFrame(s, 0.37);
    expect(r.state).toBe(s);
    expect(r.extras).toEqual(NO_EXTRAS);
  });
  it('closes the loop: phase 1 equals phase 0', () => { /* every shape x, y and every extras value within 1e-9 */ });
  it('wraps phases outside 0..1', () => { /* phase 1.25 equals 0.25; phase -0.75 equals 0.25, within 1e-9 */ });
  it('does not mutate the input state', () => { /* deep-clone before, toEqual after */ });
  it('moves a bar only across its length', () => { /* for 16 phases: displacement dot (cos r, sin r) is within 1e-9 of 0 */ });
  it('bar travel matches the amplitude', () => { /* max |displacement| over 720 phases is 0.04 * 800 within 0.5% */ });
  it('scales travel with loop length so peak speed is constant', () => { /* duration 12 gives 1.5x the max displacement of duration 8 */ });
  it('scales travel with amount, and amount 0 is still', () => { /* amount 2 doubles; amount 0 gives zero displacement and zero extras */ });
  it('leaves a held-still shape alone', () => { /* 4th shape x, y unchanged at phase 0.3; rowSlides[3] === 0 */ });
  it('slides rows without moving them', () => { /* rows shape x, y unchanged; |rowSlides[2]| max is 0.014 * 800 within 0.5% */ });
  it('moves glows only on an ambient background', () => { /* ambient: some phase gives non-zero offsets; type solid: always zeros */ });
  it('gives shapes different phase offsets, repeatably', () => { /* phaseOffset(1,0) !== phaseOffset(1,1); phaseOffset(1,0) === phaseOffset(1,0); phaseOffset(2,0) !== phaseOffset(1,0); all in [0,1) */ });
  it('grain seed is 0 unless grain is animated', () => { /* animateGrain false: 0; true with frameIndex 7: 7 */ });
  it('handles a state with no shapes', () => { /* shapes: [] does not throw; rowSlides is [] */ });
});
```

Write each commented body out as real assertions.

- [ ] **Step 2: Run.** `npm test`. Expected: FAIL, `./motion` not found.

- [ ] **Step 3: Implement `src/motion.ts`** to the model above. `phaseOffset` is any deterministic integer hash of `(seed, index)` mapped to `[0, 1)`; a mulberry32 step is enough.

- [ ] **Step 4: Run.** `npm test` passes; `npm run typecheck` passes.

- [ ] **Step 5: Commit** "Add the looping motion model".

---

### Task 3: Renderer inputs

**Files:**
- Modify: `src/renderer/Renderer.ts`, `src/shaders/background.frag.glsl`, `src/shaders/final.frag.glsl`

**Interfaces:**
- Consumes: `RenderExtras`, `NO_EXTRAS` from Task 2.
- Produces:

```ts
renderToCanvas(state: StudioState, region: Region, quality: Quality, extras?: RenderExtras): void;
renderExport(state, rect, outW, outH, ss, mode, onProgress?, extras?: RenderExtras): Promise<Uint8ClampedArray<ArrayBuffer>>;
```

Both default `extras` to `NO_EXTRAS`.

- [ ] **Step 1: Background shader.**
  - New uniform `uniform vec4 uGlowOffset;` (crop heights). In the ambient branch of `backgroundColor()`, add `uGlowOffset.xy` to the first glow centre and `uGlowOffset.zw` to the second.
  - Row slide: `uShapeF` is full, so add `uniform float uRowSlide[MAX_SHAPES];` (scene units). In `sdRows()`, take the slide as a parameter and add `slide * (mod(ri, 2.0) * 2.0 - 1.0)` to the row's x before dividing by the segment length.

- [ ] **Step 2: Final shader.** New uniform `uniform float uGrainSeed;`. Add `uGrainSeed * vec2(37.0, 91.0)` to `sp` in the grain block. Seed 0 leaves grain exactly as it is now. Do not change the dither.

- [ ] **Step 3: Renderer.** Thread `extras` through `renderRegion()` and set the three uniforms. `Program` has no float-array helper; add one (`f1v(name, Float32Array)` using `uniform1fv`) in `src/renderer/gl.ts`.

- [ ] **Step 4: Verify nothing changed with motion off.** `npm run dev`, then in the browser console (the app is at `window.studio`):

```js
const E = await import('/src/export.ts');
const P = await import('/src/presets.ts');
const hash = async (s) => { const r = await E.exportImage(studio.renderer, s); const b = new Uint8Array(await crypto.subtle.digest('SHA-256', await r.blob.arrayBuffer())); return [...b].map(x => x.toString(16).padStart(2,'0')).join(''); };
for (const p of P.starterPresets()) { const s = structuredClone(p); s.export.width = 600; console.log(p.name, await hash(s)); }
```

Run this on `main` before the change and again after. Expected: every hash is identical. Record both lists in the commit message body.

- [ ] **Step 5: Verify the new inputs do something.** In the console, render the "Eucalyptus night + Cool white bars" preset twice through `studio.renderer.renderExport(...)` with `extras` `{ glowOffsets: [0.1, 0, 0, 0], rowSlides: [40, 0], grainSeed: 3 }` and with `NO_EXTRAS`. Expected: the pixel arrays differ, and `studio.renderer.gl.getError()` is 0.

- [ ] **Step 6: Commit** "Let the renderer take per-frame motion inputs".

---

### Task 4: Preview, Motion panel and stills

**Files:**
- Modify: `src/app.ts`, `src/export.ts`, `src/ui/panel.ts`

**Interfaces:**
- Consumes: `resolveFrame` (Task 2), renderer `extras` (Task 3).
- Produces, on `App`:

```ts
playing: boolean;                 // not saved in the state
setPlaying(on: boolean): void;    // pausing triggers a full-quality refine and saves the session
newMoment(): void;                // random motion.phase in [0,1) and a new integer motion.seed
frameAt(): { state: StudioState; extras: RenderExtras }; // resolveFrame(this.state, this.state.motion.phase)
```

- Produces, in `src/export.ts`: `buildFileName(state: StudioState, ext?: string): string` (when `ext` is given it replaces the image extension), and `exportImage` renders `resolveFrame(state, state.motion.phase)`.

- [ ] **Step 1: Render through the motion model.** `App.frame()` draws `this.frameAt()`. While `playing`, each animation frame advances `motion.phase` by `elapsedSeconds / motion.duration`, wrapped to `[0, 1)`, using `performance.now()` differences capped at 0.25 s (so a hidden tab does not jump), and renders at `'preview'` quality. Playing does not call `invalidate()` and does not write to localStorage every frame.

- [ ] **Step 2: Start and stop rules.**
  - `playing` starts `false`. Turning `motion.enabled` on sets `playing` to `!matchMedia('(prefers-reduced-motion: reduce)').matches`.
  - Turning `motion.enabled` off, or `setState()` with a state whose motion is off, sets `playing` to `false`.
  - `setState()` with motion on keeps `playing` as it was.

- [ ] **Step 3: Draw-position consistency.** `hitTest()` and the selection outline in `updateOverlay()` use the shapes from `frameAt().state`, mapped back to the base shape by index. Dragging still edits the base `x`/`y`: apply the pointer delta to the base shape, not the displaced copy.

- [ ] **Step 4: Still export.** `exportImage` uses `resolveFrame`. With motion off this is the same state object, so stills are unchanged.

- [ ] **Step 5: Panel.** A **Motion** folder after "Light & environment":
  - `enabled` ("motion"), rebuilds the panel on change.
  - When enabled: `amount` (0 to 2, step 0.01), `duration` ("loop length", options 4 s, 6 s, 8 s, 12 s), a Play/Pause button whose title reflects `app.playing`, a "New moment" button, `animateGrain` ("animate grain"), `videoQuality` (options "web (smaller, lighter grain)" and "high (grain as in the still)").
  - In the Shape folder: `still` ("hold still"), shown only when motion is enabled.

- [ ] **Step 6: Verify in the browser** (`npm run dev`, console):

```js
studio.state.motion.enabled = true; studio.setPlaying(true);
const a = studio.state.motion.phase; await new Promise(r => setTimeout(r, 1000)); const b = studio.state.motion.phase;
console.log(((b - a + 1) % 1).toFixed(3));        // expected: about 0.125 for an 8 s loop (0.10 to 0.15)
studio.setPlaying(false); studio.newMoment(); console.log(studio.state.motion.phase, studio.state.motion.seed);
```

  Then by hand: load each starter preset while playing; delete the selected shape while playing; import a preset JSON exported before this change. Expected: no console errors in any case. With the system set to reduce motion, enabling motion leaves it paused.

- [ ] **Step 7: Verify stills are unchanged.** Re-run the hash loop from Task 3 Step 4. Expected: identical hashes.

- [ ] **Step 8: Commit** "Add live motion preview and the Motion panel".

---

### Task 5: Video export

**Files:**
- Create: `src/video.ts`, `src/video.test.ts`
- Modify: `package.json`, `src/ui/panel.ts`, `index.html`, `src/style.css`

**Interfaces:**
- Consumes: `resolveFrame`, `Renderer.renderExport(..., extras)`, `outputSize`, `buildFileName(state, 'mp4')`, `VIDEO_FPS`.
- Produces, in `src/video.ts`:

```ts
export const VIDEO_BITRATE: Record<VideoQuality, number>; // bits per second. Start: web 4_500_000, high 16_000_000
export const WEB_GRAIN_SCALE: number;                     // start at 1; Task 6 sets the final value
export function videoSize(state: StudioState): { w: number; h: number };   // outputSize rounded down to even, minimum 16
export function videoFrameCount(m: MotionSettings): number;                // duration * VIDEO_FPS
export function videoGrain(grain: number, quality: VideoQuality): number;  // web: grain * WEB_GRAIN_SCALE; high: grain
export async function canEncodeVideo(w: number, h: number, bitrate: number): Promise<boolean>;
export async function exportVideo(
  renderer: Renderer,
  state: StudioState,
  opts: { onProgress?: (done: number, total: number) => void; signal?: AbortSignal },
): Promise<{ blob: Blob; name: string; w: number; h: number; frames: number }>;
export class VideoUnsupportedError extends Error {}  // browser or size cannot be encoded
```

- [ ] **Step 1: Write the failing tests** in `src/video.test.ts`:

```ts
it('rounds odd sizes down to even', () => { /* export.width 1081, crop 3:2 -> { w: 1080, h: 720 } */ });
it('keeps even sizes', () => { /* 1920x1080 hero -> { w: 1920, h: 1080 } */ });
it('counts frames', () => { /* duration 8 -> 240; 4 -> 120; 12 -> 360 */ });
it('high quality keeps grain', () => { expect(videoGrain(0.05, 'high')).toBe(0.05); });
it('web quality scales grain by WEB_GRAIN_SCALE', () => { expect(videoGrain(0.05, 'web')).toBeCloseTo(0.05 * WEB_GRAIN_SCALE); });
```

- [ ] **Step 2: Run.** `npm test`. Expected: FAIL, `./video` not found.

- [ ] **Step 3: Add Mediabunny.** `npm i mediabunny`. Fetch the current guide for writing an MP4 from a canvas, for checking encoder support at a given size and bitrate, for setting an explicit bitrate, and for colour space tagging (see Global Constraints for the command).

- [ ] **Step 4: Implement `src/video.ts`.**
  - The pure helpers first, so the tests pass.
  - `exportVideo`:
    1. Size from `videoSize`. If `canEncodeVideo` is false, throw `VideoUnsupportedError` with the message `This browser cannot encode H.264 video at ${w} × ${h}. Try a smaller output width, or use a current Chrome, Edge or Safari.` Nothing is rendered before this check.
    2. `const mb = await import('mediabunny')`. Output: MP4, in-memory target, fast start in memory, one video track from a 2D canvas of the video size, codec `avc`, bitrate `VIDEO_BITRATE[quality]`, frame rate 30, colour tagged BT.709.
    3. Work on a clone of the state with `post.grain = videoGrain(...)`.
    4. For `i` in `0 .. frames - 1`: `resolveFrame(clone, clone.motion.phase + i / frames, i)`; `renderer.renderExport(...)` for the crop rectangle at the video size with the state's supersample setting and output mode 2 (flattened); `putImageData` onto the canvas; add the frame at timestamp `i / 30` with duration `1 / 30`; call `onProgress(i + 1, frames)`.
    5. Before each frame, if `opts.signal?.aborted`, cancel the output and throw a `DOMException` named `AbortError`.
    6. Finalize, return the blob (`video/mp4`) and `buildFileName(state, 'mp4')`.
  - The crop rectangle keeps its aspect; when the even size differs from the exact ratio by a pixel, scale the rectangle's height to match the video size so the image is not stretched.

- [ ] **Step 5: Run.** `npm test` and `npm run typecheck` pass.

- [ ] **Step 6: UI.**
  - `index.html`: add `<button class="busy-cancel" hidden>Cancel</button>` inside `.busy-box`; style it in `src/style.css` to match the panel buttons.
  - `panel.ts`: a "Save video (MP4)" button under "Export image", shown only when `motion.enabled`. It pauses playback, shows the busy overlay with the text `Rendering video: frame ${done} of ${total}`, shows the Cancel button wired to an `AbortController`, and restores playback state afterwards.
  - `AbortError`: close the overlay silently. `VideoUnsupportedError` and other errors: `showError(message)`. In every case hide the Cancel button, hide the overlay and call `app.invalidate()`.

- [ ] **Step 7: Verify in a real browser.** Playwright's bundled Chromium usually has no H.264 encoder, so use installed Chrome (`npm run dev`, then the user's Chrome, or Playwright with `channel: 'chrome'`). If `canEncodeVideo(1920, 1080, 4_500_000)` is false in the browser you have, say so in your report; do not mark this step done.
  - Load "Deep Cove + Lumen diagonal banner", set format Web hero, enable motion, Save video. Then `ffprobe -v error -select_streams v:0 -show_entries stream=codec_name,width,height,nb_frames,r_frame_rate,duration,color_space -of default=nw=1 <file>`. Expected: `h264`, 1920, 1080, 240 frames, `30/1`, duration 8.0.
  - Set output width 1081 with a 3:2 crop and save. Expected: 1080 by 720, no error.
  - Start a save, press Cancel at about frame 20. Expected: overlay closes, no download, canvas redraws; a second save completes.
  - In the console, replace `VideoEncoder` with `undefined` and reload the module, or call `exportVideo` with a state sized 8192 by 8192. Expected: the plain unsupported message, and no frame is rendered (progress never reports).
  - Turn on a transparent background and save. Expected: the video shows the background colour, not black.
  - Confirm the main bundle did not absorb Mediabunny: `npm run build` lists a separate chunk for it.

- [ ] **Step 8: Commit** "Add MP4 video export".

---

### Task 6: Measure, tune and document

**Files:**
- Modify: `src/motion.ts` (amplitudes), `src/video.ts` (bitrates, `WEB_GRAIN_SCALE`), `src/motion.test.ts` and `src/video.test.ts` (only where a tuned constant is asserted), `README.md`

**Interfaces:**
- Consumes: everything above. Produces no new interfaces.

Each step below ends in a number. Put every number in the final report.

- [ ] **Step 1: Render time.** Time one Save video of the diagonal banner preset at Web hero, 8 s, with the preset's supersample setting. If it is over 5 minutes, stop here and report the time and where it goes (render, `readPixels`, encode). Do not continue tuning.

- [ ] **Step 2: Loop closure in the file.** Extract the first and last frames (`ffmpeg -i clip.mp4 -vf "select=eq(n\,0)" -frames:v 1 first.png`, and `n\,239`) and a still export at `phase + 239/240`. The last frame must match that still, and playing the file on repeat in a `<video loop>` must show no hitch at the seam. Report the mean absolute difference between the last frame and its still.

- [ ] **Step 3: Colour.** Save a still and a high-quality video of the same moment with grain 0. Draw frame 0 of the MP4 from a `<video>` element onto a canvas and read back five flat background points away from the beam; compare with the same points in the still. Pass: every channel within 2 of 255. If it fails, fix the colour tagging or range and re-measure. If it still fails, stop and report the measured differences.

- [ ] **Step 4: File size and grain.** Save web quality, 8 s, Web hero, for each of the five studio-look starter presets. If any is over 5.0 MB:
  - Lower `VIDEO_BITRATE.web` only as far as the picture stays free of visible blocking in the dark areas.
  - Then lower `WEB_GRAIN_SCALE` through 0.5, 0.25 and 0 until every preset is at or under 5.0 MB.
  - Update the panel label for web quality if the final scale is 1 (no grain change, so it must not say "lighter grain").
  Report the final bitrate, scale and the five sizes.

- [ ] **Step 5: Amplitudes.** Open the earlier studio (`~/Downloads/Webspenser fluted glass studio.html`) beside the app, both on the Beam scene on Deep Cove, then Orb, then Bars. Adjust `AMPLITUDE` until, at amount 1 and 8 s, the motion is as slow and calm as the earlier studio's. Update the two test assertions that use `0.04` and `0.014` to read from `AMPLITUDE`. Report the final values.

- [ ] **Step 6: README.** Add a "Motion and video" section after "Quick looks": what moves, the Motion folder controls, that loops are seamless, loop lengths, Save video, web against high quality (state the measured grain behaviour), measured render time, and the browser requirement. Add `src/motion.ts` and `src/video.ts` to the project layout list. State only what Steps 1 to 5 measured.

- [ ] **Step 7: Final checks.** `npm test`, `npm run typecheck`, `npm run build` all pass. Re-run the still hash loop from Task 3 Step 4 against `main`. Expected: identical.

- [ ] **Step 8: Commit** "Tune motion and video export; document them".
