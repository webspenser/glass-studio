import { Pane, FolderApi } from 'tweakpane';
import type { App } from '../app';
import { showError } from '../app';
import { ASPECTS, FORMATS, LOOP_DURATIONS, ShapeType, StudioState, cloneState, makeShape, newId } from '../state';
import { GROUNDS, LIGHTS, SCENES, STUDIO_FLUTE_SHARE, Look, applyLook } from '../looks';
import { cloudDelete, cloudGet, cloudList, cloudSave, cloudSignedIn } from '../cloud';
import { applyFormat } from '../format';
import { designLink } from '../link';
import { downloadJSON, importJSONFile, loadUserPresets, randomize, saveUserPresets, starterPresets } from '../presets';
import { SIZE_PRESETS, buildFileName, downloadBlob, exportImage, outputSize } from '../export';
import { parseHDR } from '../hdr';
import { exportVideo, videoSize } from '../video';
import { nextMotionKey, pinMotionKeys } from '../motion';
import { createGate } from './gate';
import { MAX_SHAPES } from '../renderer/Renderer';

/**
 * The control panel (Tweakpane). It is rebuilt whenever the *structure* changes
 * (preset loaded, shape added/removed/selected) and refreshed in place for value
 * changes coming from the canvas (dragging shapes / crop).
 */
export class Panel {
  private pane!: Pane;
  private expanded = new Map<string, boolean>();
  private userPresets: StudioState[] = loadUserPresets();
  private starters = starterPresets();
  private ui = { preset: '' };
  private readouts = new Set<unknown>();
  private exportGate = createGate(); // one export at a time, image or video
  private look: Look = { ground: 'cove', scene: 'beam', light: 'lumen' };
  // The cloud library is only there for someone signed in through Cloudflare Access.
  private cloud = { signedIn: false, names: [] as string[], pick: '' };
  /** A cloud save that found the name taken; saving the same name again before `until` replaces it. */
  private cloudReplace: { name: string; until: number } | null = null;

  constructor(private app: App, private container: HTMLElement) {
    this.ui.preset = app.state.name;
    this.build();
    // Checked in the background: the panel is already built and never waits for it.
    void this.refreshCloud();
    window.addEventListener('focus', () => void this.refreshCloud());
    app.onExternalChange = () => this.pane.refresh();
    app.onSelectionChange = () => this.build();
  }

  // ------------------------------------------------------------------ build

  /**
   * Rebuild from inside a control's own change handler. The rebuild is deferred
   * until Tweakpane has finished delivering the change: disposing the pane
   * mid-delivery throws "View has been already disposed" and drops the redraw.
   */
  private rebuild(): void {
    queueMicrotask(() => this.build());
  }

  build(): void {
    const scroll = this.container.scrollTop;
    if (this.pane) {
      this.rememberFolders(this.pane);
      this.pane.dispose();
    }
    const app = this.app;
    const st = app.state;
    const pane = new Pane({ container: this.container, title: 'Fluted Glass Studio' });
    this.pane = pane;

    // Every value change re-renders; mid-drag changes use preview quality.
    // Read-only rows poll their value and report each poll as a change; those are not edits.
    this.readouts.clear();
    pane.on('change', (ev) => {
      if (this.readouts.has(ev.target)) return;
      app.invalidate(!ev.last);
      if (ev.last) app.endInteraction();
    });

    this.buildPresets(pane);
    this.buildLook(pane);
    this.buildBackground(pane, st);
    this.buildShapes(pane, st);
    this.buildGlass(pane, st);
    this.buildLighting(pane, st);
    this.buildMotion(pane, st);
    this.buildPost(pane, st);
    this.buildCropExport(pane, st);

    this.restoreFolders(pane);
    this.container.scrollTop = scroll;
  }

  private folder(parent: Pane | FolderApi, title: string, expanded = false): FolderApi {
    return parent.addFolder({ title, expanded: this.expanded.get(title) ?? expanded });
  }

  private rememberFolders(pane: Pane): void {
    const remember = (children: readonly unknown[]): void => {
      for (const child of children) {
        const f = child as FolderApi;
        if (typeof f.title !== 'string' || !('expanded' in f)) continue;
        this.expanded.set(f.title, f.expanded);
        remember(f.children);
      }
    };
    remember(pane.children);
  }

  private restoreFolders(_pane: Pane): void {
    /* expansion is applied at creation time via this.folder() */
  }

  // ------------------------------------------------------------------ presets

  private allPresets(): StudioState[] {
    return [...this.starters, ...this.userPresets];
  }

  private buildPresets(pane: Pane): void {
    const app = this.app;
    const f = this.folder(pane, 'Presets', true);
    const names = this.allPresets().map((p) => p.name);
    const options: Record<string, string> = {};
    for (const n of names) options[n] = n;
    if (!(this.ui.preset in options)) options[this.ui.preset || '(current)'] = this.ui.preset;
    f.addBinding(this.ui, 'preset', { label: 'load', options }).on('change', (ev) => {
      const p = this.allPresets().find((x) => x.name === ev.value);
      // Loading rebuilds the panel, so wait until this change has been delivered (see rebuild()).
      if (p) queueMicrotask(() => this.load(cloneState(p)));
    });
    f.addBinding(app.state, 'name', { label: 'name' });
    f.addButton({ title: 'Save preset (localStorage)' }).on('click', () => {
      const name = app.state.name.trim() || 'Untitled';
      app.state.name = name;
      const snap = app.snapshot();
      if (this.starters.some((s) => s.name === name)) {
        snap.name = name + ' (copy)';
        app.state.name = snap.name;
      }
      const idx = this.userPresets.findIndex((p) => p.name === snap.name);
      if (idx >= 0) this.userPresets[idx] = snap;
      else this.userPresets.push(snap);
      saveUserPresets(this.userPresets);
      this.ui.preset = snap.name;
      this.build();
    });
    f.addButton({ title: 'Delete saved preset' }).on('click', () => {
      const name = app.state.name;
      const before = this.userPresets.length;
      this.userPresets = this.userPresets.filter((p) => p.name !== name);
      if (this.userPresets.length === before) return showError(`"${name}" is not a saved user preset (starter presets can't be deleted).`);
      saveUserPresets(this.userPresets);
      this.build();
    });
    f.addButton({ title: 'Export current as JSON' }).on('click', () => downloadJSON(app.snapshot(), `${app.state.name || 'preset'}.json`));
    f.addButton({ title: 'Copy link' }).on('click', async () => {
      // The link carries the whole design; opening it on this site shows the same design.
      const link = await designLink(app.snapshot(), location.origin + location.pathname);
      try {
        await navigator.clipboard.writeText(link);
        showError('Link copied.');
      } catch {
        showError('Could not copy. Here is the link:\n' + link);
      }
    });
    f.addButton({ title: 'Export all saved as JSON' }).on('click', () => downloadJSON(this.userPresets, 'glass-presets.json'));
    f.addButton({ title: 'Import JSON…' }).on('click', async () => {
      try {
        const list = await importJSONFile();
        if (!list.length) return;
        for (const p of list) {
          const idx = this.userPresets.findIndex((x) => x.name === p.name);
          if (idx >= 0) this.userPresets[idx] = p;
          else this.userPresets.push(p);
        }
        saveUserPresets(this.userPresets);
        this.load(cloneState(list[0]));
      } catch (e) {
        showError('Could not import presets: ' + e);
      }
    });
    f.addButton({ title: '🎲 Randomize' }).on('click', () => this.load(randomize(app.state), false));
    this.buildCloud(f);
  }

  // ------------------------------------------------------------ cloud library

  /** Ask the server whether we are signed in and what the library holds; rebuild only if that changed. */
  private async refreshCloud(): Promise<void> {
    const signedIn = await cloudSignedIn();
    const names = signedIn ? await cloudList().catch(() => this.cloud.names) : [];
    const before = JSON.stringify([this.cloud.signedIn, this.cloud.names]);
    this.cloud.signedIn = signedIn;
    this.cloud.names = names;
    if (!names.includes(this.cloud.pick)) this.cloud.pick = names[0] ?? '';
    if (JSON.stringify([signedIn, names]) !== before) this.build();
  }

  private buildCloud(parent: FolderApi): void {
    const app = this.app;
    const f = this.folder(parent, 'Cloud library', false);
    if (!this.cloud.signedIn) {
      f.addButton({ title: 'Sign in to use the cloud library' }).on('click', () => window.open('/developer', '_blank', 'noopener'));
      return;
    }
    const failed = (e: unknown) => showError(e instanceof Error ? e.message : String(e));
    const { names } = this.cloud;
    if (names.length) {
      const options: Record<string, string> = {};
      for (const n of names) options[n] = n;
      // Choosing a cloud preset changes nothing in the design, so it is not an edit.
      this.readouts.add(f.addBinding(this.cloud, 'pick', { label: 'cloud', options }));
    }
    f.addButton({ title: 'Load from cloud', disabled: !names.length }).on('click', async () => {
      try {
        this.load(await cloudGet(this.cloud.pick));
      } catch (e) {
        failed(e);
      }
    });
    f.addButton({ title: 'Save to cloud' }).on('click', async () => {
      const name = app.state.name.trim() || 'Untitled';
      app.state.name = name;
      const replace = this.cloudReplace?.name === name && Date.now() < this.cloudReplace.until;
      this.cloudReplace = null;
      try {
        await cloudSave(app.snapshot(), replace);
        showError(`Saved "${name}" to the cloud library.`);
        this.cloud.pick = name;
        await this.refreshCloud();
      } catch (e) {
        if (e instanceof Error && e.message.includes('already exists')) {
          this.cloudReplace = { name, until: Date.now() + 10_000 };
          showError(`"${name}" is already in the cloud library. Save again to replace it.`);
        } else failed(e);
      }
    });
    f.addButton({ title: 'Delete from cloud', disabled: !names.length }).on('click', async () => {
      const name = this.cloud.pick;
      try {
        await cloudDelete(name);
        showError(`Deleted "${name}" from the cloud library.`);
        await this.refreshCloud();
      } catch (e) {
        failed(e);
      }
    });
    f.addButton({ title: 'Developer settings' }).on('click', () => window.open('/developer', '_blank', 'noopener'));
  }

  /** Show a design that came from outside the panel (a link, or the design a link replaced). */
  loadDesign(s: StudioState): void {
    this.load(s);
  }

  private load(s: StudioState, refit = true): void {
    this.ui.preset = s.name;
    const view = { ...this.app.view };
    this.app.setState(s);
    if (!refit) Object.assign(this.app.view, view);
    this.build();
  }

  // ------------------------------------------------------------------ looks

  /** Quick looks: ground + scene + light colour, sized to the current crop. */
  private buildLook(pane: Pane): void {
    const f = this.folder(pane, 'Quick look', true);
    const opts = (rec: Record<string, { label: string } | string>) => {
      const o: Record<string, string> = {};
      for (const [k, v] of Object.entries(rec)) o[typeof v === 'string' ? v : v.label] = k;
      return o;
    };
    // These pick the look; nothing changes until "Apply look".
    f.addBinding(this.look, 'ground', { options: opts(GROUNDS) });
    f.addBinding(this.look, 'scene', { label: 'behind the glass', options: opts(SCENES) });
    f.addBinding(this.look, 'light', { label: 'light colour', options: opts(LIGHTS) });
    f.addButton({ title: 'Apply look (replaces shapes + glass)' }).on('click', () => {
      applyLook(this.app.state, this.look);
      this.app.selectedId = null;
      this.app.invalidate();
      this.build();
    });
  }

  // ------------------------------------------------------------------ background

  private buildBackground(pane: Pane, st: StudioState): void {
    const B = st.background;
    const f = this.folder(pane, 'Background', true);
    f.addBinding(B, 'type', { label: 'fill', options: { solid: 'solid', 'linear gradient': 'linear', 'radial gradient': 'radial', 'ambient (two soft glows)': 'ambient' } }).on('change', () => this.rebuild());
    f.addBinding(B, 'color', { label: B.type === 'solid' ? 'color' : B.type === 'ambient' ? 'base color' : B.type === 'radial' ? 'centre color' : 'start color' });
    if (B.type === 'ambient') {
      f.addBinding(B, 'color2', { label: 'upper-left glow' });
      f.addBinding(B, 'color3', { label: 'lower-right glow' });
    } else if (B.type !== 'solid') {
      f.addBinding(B, 'color2', { label: B.type === 'radial' ? 'edge color' : 'end color' });
      f.addButton({ title: 'Swap colors' }).on('click', () => {
        [B.color, B.color2] = [B.color2, B.color];
        this.app.invalidate();
        this.pane.refresh();
      });
    }
    if (B.type === 'linear') f.addBinding(B, 'angle', { label: 'angle °', min: -180, max: 180, step: 1 });
    if (B.type === 'radial') {
      f.addBinding(B, 'cx', { label: 'centre x', min: -0.5, max: 1.5, step: 0.005 });
      f.addBinding(B, 'cy', { label: 'centre y', min: -0.5, max: 1.5, step: 0.005 });
      f.addBinding(B, 'radius', { min: 0.05, max: 2, step: 0.005 });
    }
    f.addBinding(B, 'transparent', { label: 'transparent' });
  }

  // ------------------------------------------------------------------ shapes

  private buildShapes(pane: Pane, st: StudioState): void {
    const app = this.app;
    const f = this.folder(pane, 'Shapes', true);
    const add = (type: ShapeType) => {
      if (st.shapes.length >= MAX_SHAPES) return showError(`Maximum ${MAX_SHAPES} shapes.`);
      const c = st.crop;
      pinMotionKeys(st.shapes);
      const s = makeShape({
        motionKey: nextMotionKey(st.shapes),
        type,
        x: Math.round(c.x + c.w / 2),
        y: Math.round(c.y + c.h / 2),
        width: type === 'circle' ? Math.round(c.w * 0.4) : type === 'rows' ? Math.round(c.w * 2) : Math.round(c.w * 0.6),
        height: type === 'rows' ? Math.round((c.h * 11) / 7) : Math.round(c.w * 0.12),
        rows: 11,
        segment: Math.round(c.h / 0.9),
        color: type === 'circle' ? '#ffffff' : '#259572',
        rotation: type === 'bar' ? -20 : 0,
        ...(type === 'rows' ? { roundness: 0, glow: 0 } : {}),
      });
      st.shapes.push(s);
      app.selectedId = s.id;
      app.invalidate();
      this.build();
    };
    f.addButton({ title: '+ Circle' }).on('click', () => add('circle'));
    f.addButton({ title: '+ Bar' }).on('click', () => add('bar'));
    f.addButton({ title: '+ Bar rows' }).on('click', () => add('rows'));

    if (!st.shapes.length) return;
    const options: Record<string, string> = { '— none —': '' };
    st.shapes.forEach((s, i) => (options[`${i + 1}. ${s.type} ${s.color}`] = s.id));
    const sel = { id: app.selectedId ?? '' };
    f.addBinding(sel, 'id', { label: 'selected', options }).on('change', (ev) => {
      app.selectedId = ev.value || null;
      this.rebuild();
    });

    const s = app.selected;
    if (!s) return;
    const sf = f.addFolder({ title: `Shape ${st.shapes.indexOf(s) + 1}`, expanded: true });
    sf.addBinding(s, 'type', { options: { circle: 'circle', bar: 'bar', 'bar rows': 'rows' } }).on('change', () => this.rebuild());
    sf.addBinding(s, 'fill', { options: { solid: 'solid', 'linear gradient': 'linear', 'core glow (edge → centre)': 'core' } }).on('change', () => this.rebuild());
    sf.addBinding(s, 'color', { label: s.fill === 'core' ? 'edge color' : s.fill === 'linear' ? 'start color' : 'color' });
    if (s.fill !== 'solid') sf.addBinding(s, 'color2', { label: s.fill === 'core' ? 'centre color' : 'end color' });
    if (s.fill === 'core') sf.addBinding(s, 'coreSize', { label: 'core size', min: 0.02, max: 1, step: 0.01 });
    if (s.fill === 'linear') sf.addBinding(s, 'gradientAngle', { label: 'gradient angle °', min: -180, max: 180, step: 1 });
    sf.addBinding(s, 'opacity', { min: 0, max: 1, step: 0.01 });
    sf.addBinding(s, 'x', { min: st.crop.x - st.crop.w * 0.5, max: st.crop.x + st.crop.w * 1.5, step: 1 });
    sf.addBinding(s, 'y', { min: st.crop.y - st.crop.h * 0.5, max: st.crop.y + st.crop.h * 1.5, step: 1 });
    sf.addBinding(s, 'width', { label: s.type === 'circle' ? 'diameter' : s.type === 'rows' ? 'block width' : 'length', min: 4, max: 6000, step: 1 });
    if (s.type !== 'circle') {
      sf.addBinding(s, 'height', { label: s.type === 'rows' ? 'block height' : 'thickness', min: 2, max: 4000, step: 1 });
      sf.addBinding(s, 'roundness', { label: 'rounded ends', min: 0, max: 1, step: 0.01 });
    }
    if (s.type === 'rows') {
      sf.addBinding(s, 'rows', { min: 1, max: 40, step: 1 });
      sf.addBinding(s, 'rowFill', { label: 'bar thickness', min: 0.05, max: 1, step: 0.01 });
      sf.addBinding(s, 'segment', { label: 'bar length', min: 10, max: 4000, step: 1 });
      sf.addBinding(s, 'segmentGap', { label: 'gap between bars', min: 0, max: 0.9, step: 0.005 });
      sf.addBinding(s, 'stagger', { label: 'row stagger', min: 0, max: 1, step: 0.01 });
    }
    sf.addBinding(s, 'rotation', { min: -180, max: 180, step: 0.5 });
    sf.addBinding(s, 'blur', { label: 'blur / soft edge', min: 0, max: 200, step: 0.5 });
    sf.addBinding(s, 'glow', { min: 0, max: 2, step: 0.01 });
    sf.addBinding(s, 'glowRadius', { label: 'glow radius', min: 4, max: 600, step: 1 });
    if (st.motion.enabled) sf.addBinding(s, 'still', { label: 'hold still' });
    sf.addButton({ title: 'Duplicate' }).on('click', () => {
      if (st.shapes.length >= MAX_SHAPES) return;
      pinMotionKeys(st.shapes);
      const d = { ...s, id: newId(), x: s.x + 30, y: s.y + 30, motionKey: nextMotionKey(st.shapes) };
      st.shapes.push(d);
      app.selectedId = d.id;
      app.invalidate();
      this.build();
    });
    sf.addButton({ title: 'Bring forward' }).on('click', () => this.reorder(s.id, +1));
    sf.addButton({ title: 'Send backward' }).on('click', () => this.reorder(s.id, -1));
    sf.addButton({ title: 'Delete shape' }).on('click', () => {
      st.shapes = st.shapes.filter((x) => x.id !== s.id);
      app.selectedId = null;
      app.invalidate();
      this.build();
    });
  }

  private reorder(id: string, dir: number): void {
    const arr = this.app.state.shapes;
    const i = arr.findIndex((s) => s.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= arr.length) return;
    [arr[i], arr[j]] = [arr[j], arr[i]];
    this.app.invalidate();
    this.build();
  }

  // ------------------------------------------------------------------ glass

  private buildGlass(pane: Pane, st: StudioState): void {
    const g = st.glass;
    const f = this.folder(pane, 'Glass', true);
    f.addBinding(g, 'enabled', { label: 'show glass' });
    f.addBinding(g, 'profile', { options: { 'flat': 'flat', 'convex (reeded)': 'convex', 'concave (fluted)': 'concave' } });
    f.addBinding(g, 'slatWidth', { label: 'slat width', min: 4, max: 400, step: 0.5 });
    // The same width as a share of the crop width, so it reads the same at any output size.
    const share = {
      get pct() {
        return (g.slatWidth / Math.max(st.crop.w, 1)) * 100;
      },
      set pct(v: number) {
        g.slatWidth = Math.round(v * st.crop.w) / 100;
      },
    };
    f.addBinding(share, 'pct', { label: 'width % of crop', min: 0.3, max: 20, step: 0.05 });
    f.addButton({ title: `Studio flute width (${(STUDIO_FLUTE_SHARE * 100).toFixed(1)}% of crop)` }).on('click', () => {
      share.pct = STUDIO_FLUTE_SHARE * 100;
      this.app.invalidate();
      this.pane.refresh();
    });
    f.addBinding(g, 'gap', { min: 0, max: 200, step: 0.5 });
    f.addBinding(g, 'offset', { label: 'array offset', min: -200, max: 200, step: 0.5 });
    f.addBinding(g, 'slant', { label: 'slant °', min: -60, max: 60, step: 0.1 });
    f.addBinding(g, 'yaw', { label: 'slat turn (Y) °', min: -80, max: 80, step: 0.1 });
    f.addBinding(g, 'arrayRotation', { label: 'array rotation °', min: -180, max: 180, step: 0.1 });

    const o = f.addFolder({ title: 'Optics', expanded: true });
    o.addBinding(g, 'curvature', { label: 'profile depth', min: 0, max: 1, step: 0.01 });
    o.addBinding(g, 'profileShape', { label: 'reed shape', min: 1, max: 10, step: 0.05 });
    o.addBinding(g, 'ior', { label: 'IOR', min: 1, max: 2.4, step: 0.001 });
    o.addBinding(g, 'dispersion', { min: 0, max: 0.2, step: 0.001 });
    o.addBinding(g, 'roughness', { label: 'frost / roughness', min: 0, max: 1, step: 0.005 });
    o.addBinding(g, 'tint');
    o.addBinding(g, 'tintStrength', { label: 'tint strength', min: 0, max: 1, step: 0.01 });
    o.addBinding(g, 'thickness', { min: 1, max: 200, step: 0.5 });
    o.addBinding(g, 'distance', { label: 'gap to background', min: 0, max: 400, step: 0.5 });

    const s = f.addFolder({ title: 'Surface', expanded: false });
    s.addBinding(g, 'bevel', { min: 0, max: 0.5, step: 0.005 });
    s.addBinding(g, 'bevelHighlight', { label: 'bevel highlight', min: 0, max: 2, step: 0.01 });
    s.addBinding(g, 'innerShadow', { label: 'inner shadow', min: 0, max: 1, step: 0.01 });
    s.addBinding(g, 'reflection', { min: 0, max: 2, step: 0.01 });
    s.addBinding(g, 'specular', { min: 0, max: 3, step: 0.01 });
    s.addBinding(g, 'shading', { label: 'reed shading', min: 0, max: 1, step: 0.01 });

    const h = f.addFolder({ title: 'Highlight & seam', expanded: false });
    h.addBinding(g, 'highlight', { label: 'highlight stripe', min: 0, max: 2, step: 0.01 });
    h.addBinding(g, 'highlightPos', { label: 'stripe position', min: -0.5, max: 0.5, step: 0.005 });
    h.addBinding(g, 'highlightWidth', { label: 'stripe width', min: 0.01, max: 0.5, step: 0.005 });
    h.addBinding(g, 'highlightColor', { label: 'stripe color' });
    h.addBinding(g, 'seam', { label: 'seam darkness', min: 0, max: 1, step: 0.01 });
    h.addBinding(g, 'seamWidth', { label: 'seam width', min: 0.005, max: 0.25, step: 0.005 });
  }

  // ------------------------------------------------------------------ lighting

  private buildLighting(pane: Pane, st: StudioState): void {
    const L = st.lighting;
    const f = this.folder(pane, 'Light & environment');
    f.addBinding(L, 'lightAngle', { label: 'light angle °', min: -180, max: 180, step: 0.5 });
    f.addBinding(L, 'lightElevation', { label: 'light elevation °', min: 5, max: 90, step: 0.5 });
    f.addBinding(L, 'caustics', { min: 0, max: 1.5, step: 0.01 });
    f.addBinding(L, 'shadow', { label: 'contact shadow', min: 0, max: 1, step: 0.01 });
    f.addBinding(L, 'shadowSoftness', { label: 'shadow softness', min: 0, max: 80, step: 0.5 });
    f.addBinding(L, 'envIntensity', { label: 'env intensity', min: 0, max: 4, step: 0.01 });
    f.addBinding(L, 'envRotation', { label: 'env rotation °', min: -180, max: 180, step: 0.5 });
    f.addButton({ title: 'Load .hdr environment…' }).on('click', () => this.loadHDR());
    f.addButton({ title: 'Use built-in studio env' }).on('click', () => {
      this.app.renderer.clearCustomEnv();
      this.app.invalidate();
    });
  }

  // ------------------------------------------------------------------ motion

  private buildMotion(pane: Pane, st: StudioState): void {
    const app = this.app;
    const m = st.motion;
    const f = this.folder(pane, 'Motion');
    f.addBinding(m, 'enabled', { label: 'motion' }).on('change', () => {
      // Start moving straight away, unless the system asks for reduced motion.
      app.setPlaying(m.enabled && !window.matchMedia('(prefers-reduced-motion: reduce)').matches);
      this.rebuild();
    });
    if (!m.enabled) return;
    f.addBinding(m, 'amount', { min: 0, max: 2, step: 0.01 });
    f.addBinding(m, 'duration', { label: 'loop length', options: Object.fromEntries(LOOP_DURATIONS.map((d) => [`${d} s`, d])) });
    const play = f.addButton({ title: app.playing ? 'Pause' : 'Play' });
    play.on('click', () => {
      app.setPlaying(!app.playing);
      play.title = app.playing ? 'Pause' : 'Play';
    });
    f.addButton({ title: 'New moment' }).on('click', () => app.newMoment());
    f.addBinding(m, 'animateGrain', { label: 'animate grain' });
    f.addBinding(m, 'videoQuality', { label: 'video quality', options: { 'web (smaller file)': 'web', 'high (closest to the still)': 'high' } });
  }

  private loadHDR(): void {
    const input = document.createElement('input');
    input.type = 'file';
    input.accept = '.hdr';
    input.onchange = async () => {
      const file = input.files?.[0];
      if (!file) return;
      try {
        const img = parseHDR(await file.arrayBuffer());
        this.app.renderer.setCustomEnv(img.data, img.width, img.height);
        this.app.invalidate();
      } catch (e) {
        showError('Could not load HDR: ' + e);
      }
    };
    input.click();
  }

  // ------------------------------------------------------------------ post

  private buildPost(pane: Pane, st: StudioState): void {
    const p = st.post;
    const f = this.folder(pane, 'Finish');
    f.addBinding(p, 'toneMap', { label: 'tone mapping', options: { 'none (brand-exact)': 'none', ACES: 'aces' } });
    f.addBinding(p, 'exposure', { min: -3, max: 3, step: 0.01 });
    f.addBinding(p, 'grain', { label: 'film grain', min: 0, max: 0.2, step: 0.001 });
    f.addBinding(p, 'grainSize', { label: 'grain size', min: 0.3, max: 6, step: 0.05 });
  }

  // ------------------------------------------------------------------ crop + export

  private buildCropExport(pane: Pane, st: StudioState): void {
    const app = this.app;
    const c = st.crop;
    const e = st.export;
    const f = this.folder(pane, 'Crop & export', true);
    f.addBinding(c, 'visible', { label: 'show crop' });
    // Named formats set the crop ratio and the output width in one step.
    const formatOpts: Record<string, string> = { '— none —': '' };
    for (const fm of FORMATS) formatOpts[`${fm.label} · ${fm.w} × ${fm.h}`] = fm.id;
    f.addBinding(c, 'target', { label: 'format', options: formatOpts }).on('change', (ev) => {
      applyFormat(st, ev.value);
      this.rebuild();
    });
    const aspectOpts: Record<string, string> = {};
    for (const k of Object.keys(ASPECTS)) aspectOpts[k] = k;
    f.addBinding(c, 'aspect', { options: aspectOpts }).on('change', () => {
      c.target = '';
      app.enforceCropAspect('center');
      this.rebuild();
    });
    if (c.aspect === 'custom') {
      const onCustom = () => {
        c.target = '';
        app.enforceCropAspect('center');
      };
      f.addBinding(c, 'customW', { label: 'ratio W', min: 1, max: 8192, step: 1 }).on('change', onCustom);
      f.addBinding(c, 'customH', { label: 'ratio H', min: 1, max: 8192, step: 1 }).on('change', onCustom);
    }
    f.addButton({ title: 'Zoom view to crop (F)' }).on('click', () => app.fitViewToCrop());

    f.addBlade({ view: 'separator' });
    f.addBinding(e, 'width', { label: 'output width', min: 64, max: 8192, step: 1 });
    const sizes = f.addFolder({ title: 'Size presets (width)', expanded: false });
    for (const [label, w] of Object.entries(SIZE_PRESETS)) {
      sizes.addButton({ title: label }).on('click', () => {
        e.width = w;
        this.pane.refresh();
      });
    }
    sizes.addButton({ title: 'Short side = 1080' }).on('click', () => {
      const r = c.w / c.h;
      e.width = Math.round(r >= 1 ? 1080 * r : 1080);
      this.pane.refresh();
    });
    const info = {
      get size() {
        const { w, h } = outputSize(app.state);
        return `${w} × ${h}`;
      },
      get file() {
        return buildFileName(app.state);
      },
    };
    this.readouts.add(f.addBinding(info, 'size', { readonly: true, label: 'output' }));
    f.addBinding(e, 'format', { options: { 'PNG (alpha)': 'png', 'WebP (alpha)': 'webp', 'JPEG (flattened)': 'jpeg' } }).on('change', () => this.rebuild());
    if (e.format !== 'png') f.addBinding(e, 'quality', { min: 0.3, max: 1, step: 0.01 });
    f.addBinding(e, 'supersample', { label: 'supersample', options: { '1× (fast)': 1, '2×': 2, '3×': 3, '4× (best)': 4 } });
    f.addBinding(e, 'filePattern', { label: 'file pattern' });
    this.readouts.add(f.addBinding(info, 'file', { readonly: true, label: 'file name' }));
    f.addButton({ title: '⬇  Export image' }).on('click', () => this.exportGate(() => this.doExport()));
    if (st.motion.enabled) f.addButton({ title: '⬇  Save video (MP4)' }).on('click', () => this.exportGate(() => this.doExportVideo()));
  }

  private async doExport(): Promise<void> {
    const busy = document.getElementById('busy')!;
    const bar = busy.querySelector('.bar i') as HTMLElement;
    const text = busy.querySelector('.busy-text') as HTMLElement;
    const { w, h } = outputSize(this.app.state);
    text.textContent = `Rendering ${w} × ${h} (${this.app.state.export.supersample}× supersampled)…`;
    bar.style.width = '0%';
    busy.hidden = false;
    // The preview shares the renderer with the export: pause it, and keep the keyboard off the scene.
    const wasPlaying = this.app.playing;
    this.app.setPlaying(false);
    this.app.locked = true;
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    try {
      const res = await exportImage(this.app.renderer, this.app.state, (p) => (bar.style.width = `${Math.round(p * 100)}%`));
      downloadBlob(res.blob, res.name);
    } catch (err) {
      showError('Export failed: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      busy.hidden = true;
      this.app.locked = false;
      this.app.invalidate(); // export reused GPU targets; redraw the view
      this.app.setPlaying(wasPlaying);
    }
  }

  private async doExportVideo(): Promise<void> {
    const app = this.app;
    const busy = document.getElementById('busy')!;
    const bar = busy.querySelector('.bar i') as HTMLElement;
    const text = busy.querySelector('.busy-text') as HTMLElement;
    const cancel = busy.querySelector('.busy-cancel') as HTMLButtonElement;
    const abort = new AbortController();
    const wasPlaying = app.playing;
    app.setPlaying(false); // the preview and the export share one renderer
    app.locked = true;
    const { w, h } = videoSize(app.state);
    text.textContent = `Preparing ${w} × ${h} video…`;
    bar.style.width = '0%';
    cancel.hidden = false;
    cancel.onclick = () => abort.abort();
    busy.hidden = false;
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    try {
      const res = await exportVideo(app.renderer, app.state, {
        signal: abort.signal,
        onProgress: (done, total) => {
          text.textContent = `Rendering video: frame ${done} of ${total}`;
          bar.style.width = `${Math.round((done / total) * 100)}%`;
        },
      });
      downloadBlob(res.blob, res.name);
      if (res.notices.length) showError('Video saved. ' + res.notices.join(' '));
    } catch (err) {
      // Cancelling is the user's choice, not a failure.
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        showError(err instanceof Error ? err.message : String(err));
      }
    } finally {
      cancel.hidden = true;
      cancel.onclick = null;
      busy.hidden = true;
      app.locked = false;
      app.invalidate(); // export reused GPU targets; redraw the view
      app.setPlaying(wasPlaying);
    }
  }
}
