import { Renderer, Quality, Region } from './renderer/Renderer';
import { FORMATS, Shape, StudioState, aspectRatio, cloneState } from './state';
import { saveLastSession } from './presets';
import { RenderExtras, pinMotionKeys, resolveFrame } from './motion';
import { outputSize } from './export';

/**
 * App owns the state, the viewport (pan/zoom), the render scheduler and all
 * pointer interaction on the canvas (shape dragging, crop editing, panning).
 * Rendering is on-demand: nothing is drawn unless something changed.
 */
export class App {
  state: StudioState;
  selectedId: string | null = null;
  readonly renderer: Renderer;

  // viewport: scene point at the screen centre + zoom (CSS px per scene unit)
  view = { cx: 0, cy: 0, zoom: 1 };
  private cssW = 1;
  private cssH = 1;
  private dpr = 1;

  private dirty = true;
  private interacting = false;
  private pendingFull = false;
  private fullTimer = 0;
  private saveTimer = 0;
  private lastFrameMs = 0;
  private lastTick = 0;

  /** Whether the motion preview is running. A view setting: never saved in the state. */
  playing = false;

  /** Set while an export runs: the keyboard must not edit the scene behind the overlay. */
  locked = false;

  /** Called when something the panel shows changed from the canvas side. */
  onExternalChange: (() => void) | null = null;
  onSelectionChange: (() => void) | null = null;

  private stage = document.getElementById('stage')!;
  private canvas = document.getElementById('gl') as HTMLCanvasElement;
  private cropEl = document.getElementById('crop')!;
  private cropLabel = this.cropEl.querySelector('.crop-label') as HTMLElement;
  private selEl = document.getElementById('selection')!;
  private statusEl = document.getElementById('status')!;

  constructor(initial: StudioState) {
    this.state = initial;
    pinMotionKeys(this.state.shapes);
    this.renderer = new Renderer(this.canvas);
    this.resize();
    new ResizeObserver(() => this.resize()).observe(this.stage);
    this.bindPointer();
    this.bindCrop();
    this.bindKeys();
    this.fitCropInView();
    const loop = () => {
      this.frame();
      requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }

  // ------------------------------------------------------------ scheduling

  /** Mark the image dirty. Preview quality while the user is mid-gesture. */
  invalidate(interactive = false): void {
    this.dirty = true;
    if (interactive) {
      this.interacting = true;
      this.pendingFull = true;
      clearTimeout(this.fullTimer);
      // Safety net: if no "end" event arrives, refine anyway shortly after.
      this.fullTimer = window.setTimeout(() => this.endInteraction(), 220);
    }
    clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => saveLastSession(this.state), 400);
  }

  endInteraction(): void {
    clearTimeout(this.fullTimer);
    this.interacting = false;
    if (this.pendingFull) {
      this.pendingFull = false;
      this.dirty = true;
    }
  }

  setState(s: StudioState): void {
    this.state = s;
    pinMotionKeys(s.shapes);
    if (!s.motion.enabled) this.playing = false;
    this.selectedId = s.shapes[0]?.id ?? null;
    this.enforceCropAspect('center');
    this.fitViewToCrop();
    this.invalidate();
    this.onSelectionChange?.();
  }

  snapshot(): StudioState {
    return cloneState(this.state);
  }

  /** The state as drawn at the current moment of the loop, plus the per-frame renderer inputs. */
  frameAt(): { state: StudioState; extras: RenderExtras } {
    return resolveFrame(this.state, this.state.motion.phase);
  }

  /** Start or stop the motion preview. Pausing refines the frame and saves the moment it stopped on. */
  setPlaying(on: boolean): void {
    const next = on && this.state.motion.enabled;
    if (next === this.playing) return;
    this.playing = next;
    if (!next) this.invalidate();
  }

  /** Jump to a random moment of a newly shuffled loop. */
  newMoment(): void {
    const m = this.state.motion;
    m.phase = Math.random();
    let seed = m.seed;
    while (seed === m.seed) seed = 1 + Math.floor(Math.random() * 1e6);
    m.seed = seed;
    this.invalidate(); // nothing in the panel shows the moment, so no panel refresh
  }

  private frame(): void {
    const now = performance.now();
    const m = this.state.motion;
    if (this.playing && !m.enabled) this.playing = false;
    if (this.playing) {
      // Capped so a tab that was hidden resumes where it left off instead of jumping.
      const dt = Math.min((now - this.lastTick) / 1000, 0.25);
      m.phase = (m.phase + dt / m.duration) % 1;
      this.dirty = true;
    }
    this.lastTick = now;
    this.updateOverlay();
    if (!this.dirty) return;
    this.dirty = false;
    const quality: Quality = this.interacting || this.playing ? 'preview' : 'full';
    const t0 = performance.now();
    try {
      const drawn = this.frameAt();
      this.renderer.renderToCanvas(drawn.state, this.region(), quality, drawn.extras);
    } catch (e) {
      showError(String(e));
      throw e;
    }
    this.lastFrameMs = performance.now() - t0;
    this.stage.classList.toggle('transparent', this.state.background.transparent);
    this.updateStatus(quality);
  }

  private region(): Region {
    const w = Math.round(this.cssW * this.dpr);
    const h = Math.round(this.cssH * this.dpr);
    const scale = 1 / (this.view.zoom * this.dpr);
    return {
      originX: this.view.cx - (this.cssW / 2) / this.view.zoom,
      originY: this.view.cy - (this.cssH / 2) / this.view.zoom,
      scale,
      w,
      h,
    };
  }

  private resize(): void {
    const r = this.stage.getBoundingClientRect();
    this.cssW = Math.max(1, r.width);
    this.cssH = Math.max(1, r.height);
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.cssW * this.dpr);
    this.canvas.height = Math.round(this.cssH * this.dpr);
    this.dirty = true;
  }

  // ------------------------------------------------------------ coordinates

  toScene(clientX: number, clientY: number): [number, number] {
    const r = this.canvas.getBoundingClientRect();
    return [
      this.view.cx + (clientX - r.left - this.cssW / 2) / this.view.zoom,
      this.view.cy + (clientY - r.top - this.cssH / 2) / this.view.zoom,
    ];
  }

  toScreen(x: number, y: number): [number, number] {
    return [(x - this.view.cx) * this.view.zoom + this.cssW / 2, (y - this.view.cy) * this.view.zoom + this.cssH / 2];
  }

  /** Centre + zoom the view so the crop fills the free area left of the panel. */
  fitViewToCrop(): void {
    const c = this.state.crop;
    const panelW = window.innerWidth > 900 ? 350 : 0;
    const availW = this.cssW - panelW - 80;
    const availH = this.cssH - 110;
    const zoom = Math.max(0.05, Math.min(availW / c.w, availH / c.h, 4));
    this.view.zoom = zoom;
    this.view.cx = c.x + c.w / 2 + panelW / 2 / zoom;
    this.view.cy = c.y + c.h / 2;
    this.dirty = true;
  }

  /** Place the crop so it's centred in the visible area (keeps its size). */
  fitCropInView(): void {
    this.enforceCropAspect('center');
    this.fitViewToCrop();
  }

  /** Keep crop.h consistent with the chosen aspect ratio. */
  enforceCropAspect(anchor: 'center' | 'topleft' = 'center'): void {
    const c = this.state.crop;
    const ar = aspectRatio(c);
    const area = c.w * c.h;
    const w = Math.sqrt(area * ar);
    const h = w / ar;
    if (anchor === 'center') {
      c.x += (c.w - w) / 2;
      c.y += (c.h - h) / 2;
    }
    c.w = w;
    c.h = h;
  }

  // ------------------------------------------------------------ shapes

  get selected(): Shape | undefined {
    return this.state.shapes.find((s) => s.id === this.selectedId);
  }

  select(id: string | null): void {
    if (this.selectedId === id) return;
    this.selectedId = id;
    this.onSelectionChange?.();
  }

  hitTest(x: number, y: number): Shape | undefined {
    const slop = 4 / this.view.zoom;
    // Test against where the shapes are drawn right now; hand back the shape being edited.
    const drawn = this.frameAt().state.shapes;
    for (let i = drawn.length - 1; i >= 0; i--) {
      const s = drawn[i];
      const a = (-s.rotation * Math.PI) / 180;
      const dx = x - s.x;
      const dy = y - s.y;
      const lx = dx * Math.cos(a) - dy * Math.sin(a);
      const ly = dx * Math.sin(a) + dy * Math.cos(a);
      let d: number;
      if (s.type === 'circle') d = Math.hypot(lx, ly) - s.width / 2;
      else {
        const hw = s.width / 2;
        const hh = s.height / 2;
        const r = Math.min(s.roundness * Math.min(hw, hh), hw, hh);
        const qx = Math.abs(lx) - hw + r;
        const qy = Math.abs(ly) - hh + r;
        d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
      }
      if (d <= slop + s.blur * 0.5) return this.state.shapes[i];
    }
    return undefined;
  }

  // ------------------------------------------------------------ pointer: canvas

  private spaceDown = false;

  private bindPointer(): void {
    const cv = this.canvas;
    type Drag = { kind: 'shape'; shape: Shape; ox: number; oy: number } | { kind: 'pan'; sx: number; sy: number; cx: number; cy: number };
    let drag: Drag | null = null;

    cv.addEventListener('pointerdown', (e) => {
      cv.setPointerCapture(e.pointerId);
      const [x, y] = this.toScene(e.clientX, e.clientY);
      const hit = e.button === 0 && !this.spaceDown ? this.hitTest(x, y) : undefined;
      if (hit) {
        this.select(hit.id);
        drag = { kind: 'shape', shape: hit, ox: x - hit.x, oy: y - hit.y };
      } else {
        if (e.button === 0 && !this.spaceDown) this.select(null);
        drag = { kind: 'pan', sx: e.clientX, sy: e.clientY, cx: this.view.cx, cy: this.view.cy };
      }
      cv.classList.add('dragging');
    });

    cv.addEventListener('pointermove', (e) => {
      if (!drag) {
        const [x, y] = this.toScene(e.clientX, e.clientY);
        cv.classList.toggle('can-drag', this.spaceDown || !!this.hitTest(x, y));
        return;
      }
      if (drag.kind === 'shape') {
        const [x, y] = this.toScene(e.clientX, e.clientY);
        let nx = x - drag.ox;
        let ny = y - drag.oy;
        if (e.shiftKey) {
          // Shift: snap to the crop centre lines.
          const c = this.state.crop;
          const snap = 10 / this.view.zoom;
          if (Math.abs(nx - (c.x + c.w / 2)) < snap) nx = c.x + c.w / 2;
          if (Math.abs(ny - (c.y + c.h / 2)) < snap) ny = c.y + c.h / 2;
        }
        drag.shape.x = Math.round(nx * 10) / 10;
        drag.shape.y = Math.round(ny * 10) / 10;
        this.invalidate(true);
        this.onExternalChange?.();
      } else {
        this.view.cx = drag.cx - (e.clientX - drag.sx) / this.view.zoom;
        this.view.cy = drag.cy - (e.clientY - drag.sy) / this.view.zoom;
        this.invalidate(true);
      }
    });

    const end = () => {
      if (drag) {
        drag = null;
        cv.classList.remove('dragging');
        this.endInteraction();
        this.onExternalChange?.();
      }
    };
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);

    cv.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const [x, y] = this.toScene(e.clientX, e.clientY);
        const k = Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015));
        const zoom = Math.max(0.05, Math.min(8, this.view.zoom * k));
        // keep the point under the cursor fixed
        const r = this.canvas.getBoundingClientRect();
        this.view.zoom = zoom;
        this.view.cx = x - (e.clientX - r.left - this.cssW / 2) / zoom;
        this.view.cy = y - (e.clientY - r.top - this.cssH / 2) / zoom;
        this.invalidate(true);
      },
      { passive: false },
    );
  }

  private bindKeys(): void {
    const isTyping = (t: EventTarget | null) => t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;
    window.addEventListener('keydown', (e) => {
      if (isTyping(e.target) || this.locked) return;
      if (e.code === 'Space') {
        this.spaceDown = true;
        this.canvas.classList.add('can-drag');
        e.preventDefault();
      }
      const sel = this.selected;
      if ((e.key === 'Delete' || e.key === 'Backspace') && sel) {
        this.state.shapes = this.state.shapes.filter((s) => s !== sel);
        this.selectedId = null;
        this.invalidate();
        this.onSelectionChange?.();
      }
      if (sel && e.key.startsWith('Arrow')) {
        const step = e.shiftKey ? 10 : 1;
        if (e.key === 'ArrowLeft') sel.x -= step;
        if (e.key === 'ArrowRight') sel.x += step;
        if (e.key === 'ArrowUp') sel.y -= step;
        if (e.key === 'ArrowDown') sel.y += step;
        e.preventDefault();
        this.invalidate(true);
        this.onExternalChange?.();
      }
      if (e.key === 'f' && !e.metaKey && !e.ctrlKey) this.fitViewToCrop();
    });
    window.addEventListener('keyup', (e) => {
      if (e.code === 'Space') {
        this.spaceDown = false;
        this.canvas.classList.remove('can-drag');
      }
    });
  }

  // ------------------------------------------------------------ crop overlay

  private bindCrop(): void {
    type CropDrag = { mode: string; sx: number; sy: number; start: { x: number; y: number; w: number; h: number } };
    let drag: CropDrag | null = null;

    this.cropEl.addEventListener('pointerdown', (e) => {
      const t = e.target as HTMLElement;
      const mode = t.dataset.drag;
      if (!mode) return;
      e.stopPropagation();
      t.setPointerCapture(e.pointerId);
      const [sx, sy] = this.toScene(e.clientX, e.clientY);
      const c = this.state.crop;
      drag = { mode, sx, sy, start: { x: c.x, y: c.y, w: c.w, h: c.h } };
    });

    this.cropEl.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const [x, y] = this.toScene(e.clientX, e.clientY);
      const c = this.state.crop;
      const s = drag.start;
      if (drag.mode === 'move') {
        c.x = s.x + (x - drag.sx);
        c.y = s.y + (y - drag.sy);
      } else {
        // Resize from a corner; the opposite corner is the anchor and the aspect stays locked.
        const ar = aspectRatio(c);
        const ax = drag.mode.includes('w') ? s.x + s.w : s.x;
        const ay = drag.mode.includes('n') ? s.y + s.h : s.y;
        const minW = 40 / this.view.zoom;
        let w = Math.max(Math.abs(x - ax), Math.abs(y - ay) * ar, minW);
        if (e.altKey) w = Math.max(w * 2 - s.w, minW); // (alt: resize about centre — approximated)
        const h = w / ar;
        c.w = w;
        c.h = h;
        c.x = drag.mode.includes('w') ? ax - w : ax;
        c.y = drag.mode.includes('n') ? ay - h : ay;
      }
      this.invalidate(true); // backgrounds and looks are placed relative to the crop
      this.onExternalChange?.();
      this.updateOverlay();
    });

    const end = () => {
      if (!drag) return;
      drag = null;
      this.invalidate();
      this.onExternalChange?.();
    };
    this.cropEl.addEventListener('pointerup', end);
    this.cropEl.addEventListener('pointercancel', end);
  }

  private updateOverlay(): void {
    const c = this.state.crop;
    const [x0, y0] = this.toScreen(c.x, c.y);
    const [x1, y1] = this.toScreen(c.x + c.w, c.y + c.h);
    this.cropEl.classList.toggle('hidden', !c.visible);
    Object.assign(this.cropEl.style, { left: `${x0}px`, top: `${y0}px`, width: `${x1 - x0}px`, height: `${y1 - y0}px` });
    const { w, h } = outputSize(this.state);
    const named = FORMATS.find((f) => f.id === c.target)?.label;
    const label = `${named ?? (c.aspect === 'custom' ? `${c.customW}:${c.customH}` : c.aspect)}  ·  ${w} × ${h}`;
    if (this.cropLabel.textContent !== label) this.cropLabel.textContent = label;

    // Outline the selected shape where it is drawn at this moment of the loop.
    const index = this.state.shapes.findIndex((sh) => sh.id === this.selectedId);
    const s = index < 0 ? undefined : this.frameAt().state.shapes[index];
    if (!s) {
      this.selEl.hidden = true;
    } else {
      const [sx, sy] = this.toScreen(s.x, s.y);
      const w2 = s.width * this.view.zoom + 8;
      const h2 = (s.type === 'circle' ? s.width : s.height) * this.view.zoom + 8;
      this.selEl.hidden = false;
      this.selEl.className = s.type;
      Object.assign(this.selEl.style, {
        left: `${sx - w2 / 2}px`,
        top: `${sy - h2 / 2}px`,
        width: `${w2}px`,
        height: `${h2}px`,
        transform: `rotate(${s.rotation}deg)`,
        borderRadius: s.type === 'circle' ? '50%' : `${Math.min(s.roundness * h2 / 2, h2 / 2)}px`,
      });
    }
  }

  private updateStatus(q: Quality): void {
    const z = Math.round(this.view.zoom * 100);
    const ms = this.lastFrameMs.toFixed(1);
    this.statusEl.textContent = `${z}%  ·  ${q === 'preview' ? 'preview' : 'full quality'} (${ms} ms CPU)  ·  drag shapes · space/empty-drag to pan · wheel to zoom · F to fit crop`;
  }
}

export function showError(msg: string): void {
  const el = document.getElementById('error')!;
  el.textContent = msg;
  el.hidden = false;
  window.setTimeout(() => (el.hidden = true), 9000);
}
