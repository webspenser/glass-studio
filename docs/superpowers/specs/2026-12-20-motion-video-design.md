# Motion and video export: design

Date: 2026-12-20
Status: approved 2026-12-20

## Intent

Fluted Glass Studio makes still brand images today. The earlier Webspenser studio (a single HTML file, since replaced by this app) also had slow drifting motion and an 8 second video recording. The team wants that back, for two uses:

- **Website hero backgrounds.** A muted clip that plays on repeat behind a page header. It must loop with no visible jump, look as sharp as the stills, and be small enough to load fast.
- **Social posts.** An MP4 at the post or story size that any platform accepts.

Because a hero background repeats forever, a clean loop matters more than anything else. That requirement drives the approach.

## Goals

- Shapes and the ambient background drift slowly, in the manner of the earlier studio.
- The motion repeats exactly: the frame after the last one is the first one.
- A live preview on the canvas with Play/Pause.
- "New moment" jumps to a different point and arrangement, as in the earlier studio.
- Save an MP4 of one loop at the output size of the current crop and format, at export quality.
- A still export saves the moment that is on screen.
- Motion settings are part of the studio state, so presets and JSON import/export carry them.

## Non-goals

- Per-shape motion controls (distance, direction, speed per shape). Agreed to leave for later.
- Keyframes or a timeline.
- Audio.
- WebM, GIF or image-sequence output.
- Non-looping clips.
- Animating glass settings (slat width, slant, IOR and so on) or the crop.
- Live screen recording of the canvas.

## Anti-goals

These would make the feature a failure even if it works:

- A visible jump or hitch at the loop point.
- Dropped or duplicated frames in the saved video.
- Motion fast or large enough to look frantic. The brand look is calm: one light behind glass, barely moving.
- A hero clip too large to use as a page background.
- Stills or existing presets changing appearance when motion is off.

## Constraints

- The app is a static site: Vite, TypeScript, raw WebGL2, Tweakpane. No server. Everything runs in the browser.
- Rendering is on demand. `App.frame()` draws only when `dirty` is set (`src/app.ts`). Preview quality (6 samples, half-resolution background) is used during interaction, full quality (20 samples) about 200 ms after.
- Export renders offscreen in tiles through `Renderer.renderExport()` and returns RGBA pixels (`src/renderer/Renderer.ts`). It uses 32 samples and 1 to 4 times supersampling.
- All positions are in scene units; the crop rectangle maps to the output pixels. Sizes that should follow the frame are expressed in crop heights.
- The state object (`StudioState` in `src/state.ts`) is the preset format. `normalizeState()` fills missing fields from defaults, so older presets must keep loading.
- The repo has no test runner.
- H.264 needs even pixel dimensions. All six named formats are even. Custom sizes must be rounded to even numbers for video.
- MP4 has no transparency.

## Approaches considered

1. **Live recording of the canvas** with `MediaRecorder`, as the earlier studio did. Quick to build. Rejected: the glass shader here is much heavier than the old one, so a 1920 by 1080 recording can drop frames; the loop point lands wherever a timer fires; and the file type depends on the browser.
2. **Frame-by-frame render, encoded in the browser.** Each frame is rendered at export quality through the existing export path, then encoded to MP4 in the page. **Chosen** by the project owner. Frames are exact, so loops close and nothing stutters, and quality matches the stills. The costs are that it is slower than real time and needs an encoder library.
3. **Frame-by-frame render saved as an image sequence**, encoded with an outside tool. Rejected: an extra step outside the studio every time does not suit a tool for quick brand assets.

## Decisions made by the project owner

- Approach 2.
- Motion is automatic: each shape moves according to its type. No per-shape motion sliders for now.
- Uses: website hero backgrounds and social posts.
- If a hero clip cannot be both small and grainy, web quality gives up grain, not size or resolution.

## Design

### The motion model

Motion is a pure function: given the state and a phase between 0 and 1, it returns the positions to draw. Phase 0 and phase 1 give identical output. Nothing else in the app keeps motion state.

Every movement is a sine or a circle that completes a whole number of cycles per loop. That is what guarantees the loop closes.

What moves, by type (amplitudes are starting points, in crop heights `H`, at amount 1; see "Left to the builder"):

| Thing | Movement | Earlier studio reference |
| --- | --- | --- |
| Bar (the beam) | Sways perpendicular to its own length | ±0.16 H, about a 30 s period |
| Circle (the orb) | Small ellipse | 0.03 H across, 0.02 H down |
| Bar rows | Rows slide sideways, alternate rows in opposite directions, back and forth | steady slide of about 0.011 H per second |
| Ambient background glows | Each glow wanders on a small ellipse | 0.06 to 0.08 H |
| Solid, linear and radial backgrounds | Do not move | not present |

The earlier studio's movements had unrelated periods (30 s, 48 s, 57 s and so on), so they never repeated. Here every movement fits the loop length. To keep the calm feel in a short loop, amplitudes must be smaller than the old ones: at one cycle per 8 s, an amplitude of about 0.04 H gives the beam the same peak speed the old tool had.

Each shape gets a phase offset derived from a seed, so shapes do not move in step with each other.

**Speed and calm.** There is no separate speed setting. Amplitudes in the table are defined for an 8 s loop and scale in proportion to the loop length, so the peak speed of every movement is the same at 4, 6, 8 and 12 seconds; a longer loop travels further, as the earlier studio did over a longer time. `amount` is the only control that makes motion faster, and at its maximum of 2 the peak speed is twice the earlier studio's. That bounds how frantic the motion can get.

**Not mechanical.** The main axis of every movement uses exactly one cycle per loop. A second axis (the down component of the orb's ellipse, the second axis of each glow) may use two cycles, and the per-shape phase offsets differ, so the shapes do not all turn at the same instant.

Bar rows need one new shader input: a slide offset applied with alternating sign per row, in `sdRows()` in `src/shaders/background.frag.glsl`. The ambient background needs its two glow centres passed in as uniforms instead of the fixed positions it has now.

### State

A new `motion` block in `StudioState`, with defaults that leave everything still:

- `enabled`: off by default. When off, nothing is displaced and the app behaves exactly as it does today.
- `amount`: scales every amplitude. 0 to 2, default 1.
- `duration`: loop length in seconds: 4, 6, 8 or 12. Default 8.
- `phase`: the moment on screen, 0 to 1.
- `seed`: sets the per-shape phase offsets.
- `animateGrain`: off by default.
- `videoQuality`: a small set of named levels (see Video export).

A new `still` flag on each shape: "hold still". Default off.

Frame rate is fixed at 30 and is not a setting.

### Preview

- A **Motion** folder in the panel: enable, amount, loop length, Play/Pause, New moment, animate grain.
- While playing, the canvas redraws every animation frame at preview quality. When paused, it refines to full quality as it does after any interaction.
- Phase advances from wall-clock time, so preview speed is right even when frames are slow.
- **New moment** sets a random `phase` and a new `seed`.
- With motion enabled and paused, the canvas shows the displaced positions at the current phase. A still export saves that.
- Playback starts paused if the system asks for reduced motion.
- Dragging a shape edits its base position. The selection outline follows where the shape is drawn.

### Video export

- A **Save video** button beside the image export, in Crop & export.
- One loop is `duration × 30` frames. Frame `i` uses phase `phase + i / frames`, so the clip starts at the moment on screen.
- Each frame is rendered at the output size through the existing export path, with the export supersample setting, then handed to the encoder with timestamp `i / 30` and duration `1 / 30`.
- Encoder: the **Mediabunny** library (`Output`, `Mp4OutputFormat`, `BufferTarget`, `CanvasSource` with codec `avc`). It is loaded with a dynamic import when the button is first pressed, so the main bundle does not grow.
- MP4 is written with the index at the front (Mediabunny's in-memory fast start), so a hero clip starts playing before it has fully downloaded.
- Before rendering, the app asks the browser whether it can encode H.264 at the requested size. If it cannot, the button reports that plainly and nothing is rendered.
- A transparent background is flattened onto the background colour, as JPEG export does.
- Grain: by default the grain pattern is the same in every frame. With **animate grain** on, each frame gets a different pattern.
- Progress shows frames done out of the total, in the existing busy overlay, with a **Cancel** button. Cancel stops rendering and discards the partial file.
- File name: the existing file pattern, with the extension `.mp4`.
- **Colour.** A flat brand colour in the video must match the still and the page. The encoder output is tagged BT.709 with its range stated, and the plan includes a check: decode a frame of the saved MP4 and compare flat areas against the still export of the same moment. Pass is within 2 levels per channel (out of 255). If that cannot be reached, the builder reports it and does not ship a visible shift.
- `videoQuality` has two levels:
  - **web**, for hero backgrounds. Smaller file. If the clip cannot meet the size target with the state's grain, web quality reduces the grain in the video, and the panel says so next to the setting. Resolution and frame rate are not reduced.
  - **high**, for social uploads, which the platform re-encodes. Grain matches the still exactly; file size is not constrained.

### Looks and presets

- Quick looks do not need motion values of their own, because motion is automatic by type.
- Starter presets ship with motion off, so the preset list looks the same as today.

## Calls made by the designer, not the project owner

Flagged so they can be checked:

- MP4 (H.264) only.
- 30 frames per second, fixed.
- Loop lengths of 4, 6, 8 or 12 seconds, default 8.
- No speed slider. The earlier studio had one; here `amount` and loop length cover it, and peak speed is capped at twice the earlier studio's (see "Speed and calm").
- Video colour must match the stills within 2 levels per channel.
- Render time limit: if one 8 s loop at 1920 by 1080 takes more than 5 minutes on the project owner's laptop, the builder stops and reports before tuning further. Samples or supersampling are not cut for video without saying so.
- Grain still by default.
- Mediabunny as the encoder library.
- "New moment" changes both the phase and the seed.
- Starter presets ship with motion off.
- Motion off by default in new and old states.
- Target for a hero clip at **web** quality: 8 s at 1920 by 1080 in about 5 MB or less. This is a target to tune towards, not a measured result.

## Left to the builder

- Exact amplitudes per type. Start from the table and tune by eye against the earlier studio (`Webspenser fluted glass studio.html`, supplied by the project owner) so the motion feels as slow and calm.
- Exact bitrates behind **web** and **high**.
- Whether frames reach the encoder through `readPixels` and a 2D canvas (the existing export path) or straight from a WebGL canvas when the output fits one tile. Measure first; the frame-by-frame time has only been estimated at one to two minutes for 8 s at 1080p and has not been measured.
- How the per-shape phase offset is derived from the seed.
- Whether to add a test runner. At minimum the motion function must be shown to give identical output at phase 0 and phase 1, and a saved MP4 must be checked for the right frame count, duration, size and a clean loop when played on repeat.
- Panel layout details inside the Motion folder.
- README update: a Motion and video section.

## Risks

- **Render time.** Unmeasured. If one loop takes many minutes at large sizes, the builder should say so and propose a faster path (fewer samples for video, or the single-tile route).
- **Browser support.** In-page H.264 encoding depends on the browser and sometimes the machine. It is checked at run time; it is not assumed.
- **Large formats.** Cover art is 2550 by 1650. Some encoders cap resolution. The run-time check covers this; the message should suggest a smaller output width.
- **File size against grain.** Film grain, even still, costs bitrate. The builder should check the 5 MB target with the default grain of the studio looks.
