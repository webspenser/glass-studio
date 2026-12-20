import { Program, Target, bindTarget, createTarget, destroyTarget, hexToLinear, hexToRgb } from './gl';
import type { StudioState } from '../state';
import { yieldToLoop } from './yield';
import { NO_EXTRAS, RenderExtras } from '../motion';

import commonSrc from '../shaders/common.glsl?raw';
import slatsSrc from '../shaders/slats.glsl?raw';
import vertSrc from '../shaders/fullscreen.vert.glsl?raw';
import bgSrc from '../shaders/background.frag.glsl?raw';
import glassSrc from '../shaders/glass.frag.glsl?raw';
import envSrc from '../shaders/env.frag.glsl?raw';
import finalSrc from '../shaders/final.frag.glsl?raw';

const HEADER = '#version 300 es\n';
export const MAX_SHAPES = 16;
export const SHAPE_IDS = { circle: 0, bar: 1, rows: 2 } as const;
export const PROFILE_IDS = { flat: 0, convex: 1, concave: 2 } as const;
export const FILL_IDS = { solid: 0, linear: 1, core: 2 } as const;
export const BG_TYPE_IDS = { solid: 0, linear: 1, radial: 2, ambient: 3 } as const;

export type Quality = 'preview' | 'full' | 'export';
export type OutputMode = 0 | 1 | 2; // premultiplied | straight | flattened

/** A rectangle of the scene mapped onto pixels. */
export interface Region {
  originX: number; // scene coords of the top-left pixel corner
  originY: number;
  scale: number; // scene units per output pixel
  w: number; // output pixels
  h: number;
}

const SAMPLES: Record<Quality, number> = { preview: 6, full: 20, export: 32 };
const DEG = Math.PI / 180;

export class Renderer {
  readonly gl: WebGL2RenderingContext;
  private half: boolean;
  private bgProg: Program;
  private glassProg: Program;
  private envProg: Program;
  private finalProg: Program;
  private bgT?: Target;
  private hdrT?: Target;
  private envT?: Target;
  private customEnv: WebGLTexture | null = null;
  private customEnvLevels = 1;
  private envBuilt = false;
  private vao: WebGLVertexArrayObject;
  private shapeA = new Float32Array(MAX_SHAPES * 4);
  private shapeB = new Float32Array(MAX_SHAPES * 4);
  private shapeC = new Float32Array(MAX_SHAPES * 4);
  private shapeD = new Float32Array(MAX_SHAPES * 4);
  private shapeE = new Float32Array(MAX_SHAPES * 4);
  private shapeF = new Float32Array(MAX_SHAPES * 4);
  private rowSlide = new Float32Array(MAX_SHAPES);
  readonly maxTex: number;

  constructor(readonly canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', {
      alpha: true,
      premultipliedAlpha: true,
      antialias: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance',
    });
    if (!gl) throw new Error('WebGL2 is not available in this browser.');
    this.gl = gl;
    this.half = !!gl.getExtension('EXT_color_buffer_float') || !!gl.getExtension('EXT_color_buffer_half_float');
    gl.getExtension('OES_texture_float_linear');
    this.maxTex = gl.getParameter(gl.MAX_TEXTURE_SIZE);

    const frag = (body: string, slats = false) => HEADER + commonSrc + '\n' + (slats ? slatsSrc + '\n' : '') + body;
    const vert = HEADER + vertSrc;
    this.bgProg = new Program(gl, vert, frag(bgSrc, true), 'background');
    this.glassProg = new Program(gl, vert, frag(glassSrc, true), 'glass');
    this.envProg = new Program(gl, vert, frag(envSrc), 'env');
    this.finalProg = new Program(gl, vert, frag(finalSrc), 'final');
    this.vao = gl.createVertexArray()!;
  }

  get hdrSupported(): boolean {
    return this.half;
  }

  // ------------------------------------------------------------------ public

  /** Draw the visible viewport to the canvas. */
  renderToCanvas(state: StudioState, region: Region, quality: Quality, extras: RenderExtras = NO_EXTRAS): void {
    this.renderRegion(state, region, quality, 1, null, 0, extras);
  }

  /**
   * Render an exact-resolution image of a scene rectangle, offscreen, in tiles
   * (keeps GPU memory bounded and sidesteps MAX_TEXTURE_SIZE). Returns top-down,
   * non-premultiplied RGBA8 pixels ready for ImageData.
   */
  async renderExport(
    state: StudioState,
    rect: { x: number; y: number; w: number; h: number },
    outW: number,
    outH: number,
    ss: number,
    mode: OutputMode,
    onProgress?: (f: number) => void,
    extras: RenderExtras = NO_EXTRAS,
  ): Promise<Uint8ClampedArray<ArrayBuffer>> {
    const gl = this.gl;
    ss = Math.max(1, Math.min(4, Math.round(ss)));
    const scale = rect.w / outW;
    const tile = Math.max(128, Math.floor(Math.min(2048, this.maxTex / 2) / ss));
    const out = new Uint8ClampedArray(new ArrayBuffer(outW * outH * 4));
    const target = createTarget(gl, tile, tile, { half: false });
    const buf = new Uint8Array(tile * tile * 4);
    const tilesX = Math.ceil(outW / tile);
    const tilesY = Math.ceil(outH / tile);
    let done = 0;
    try {
      for (let ty = 0; ty < tilesY; ty++) {
        for (let tx = 0; tx < tilesX; tx++) {
          const x0 = tx * tile;
          const y0 = ty * tile;
          const tw = Math.min(tile, outW - x0);
          const th = Math.min(tile, outH - y0);
          const region: Region = { originX: rect.x + x0 * scale, originY: rect.y + y0 * scale, scale, w: tw, h: th };
          this.renderRegion(state, region, 'export', ss, target, mode, extras);
          gl.bindFramebuffer(gl.FRAMEBUFFER, target.fb);
          gl.readPixels(0, 0, tw, th, gl.RGBA, gl.UNSIGNED_BYTE, buf);
          // readPixels is bottom-up; flip into the top-down output buffer.
          for (let row = 0; row < th; row++) {
            const src = (th - 1 - row) * tw * 4;
            const dst = ((y0 + row) * outW + x0) * 4;
            out.set(buf.subarray(src, src + tw * 4), dst);
          }
          done++;
          onProgress?.(done / (tilesX * tilesY));
          // Yield so the UI can paint progress and the GPU watchdog stays happy.
          await yieldToLoop();
        }
      }
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      destroyTarget(gl, target);
    }
    return out;
  }

  /** Replace the procedural studio environment with a loaded HDR (linear RGB float data). */
  setCustomEnv(data: Float32Array, w: number, h: number): void {
    const gl = this.gl;
    if (this.customEnv) gl.deleteTexture(this.customEnv);
    const tex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    const levels = Math.floor(Math.log2(Math.max(w, h))) + 1;
    gl.texStorage2D(gl.TEXTURE_2D, levels, gl.RGBA16F, w, h);
    // Upload as 32-bit float; WebGL converts to the half-float internal format.
    // Rows arrive top-down; flip so v=1 is "up" like the procedural env.
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, w, h, gl.RGBA, gl.FLOAT, data);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.REPEAT);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.customEnv = tex;
    this.customEnvLevels = levels;
  }

  clearCustomEnv(): void {
    if (this.customEnv) this.gl.deleteTexture(this.customEnv);
    this.customEnv = null;
  }

  // ----------------------------------------------------------------- passes

  private ensureEnv(): void {
    if (this.envBuilt) return;
    const gl = this.gl;
    const w = 1024;
    const h = 512;
    this.envT = createTarget(gl, w, h, { half: this.half, mip: true }, this.envT);
    bindTarget(gl, this.envT);
    this.envProg.use().f('uRes', w, h).f('uOrigin', 0, 0).f('uScale', 1);
    this.draw();
    gl.bindTexture(gl.TEXTURE_2D, this.envT.tex);
    gl.generateMipmap(gl.TEXTURE_2D);
    this.envBuilt = true;
  }

  private renderRegion(
    state: StudioState,
    r: Region,
    quality: Quality,
    ss: number,
    dest: Target | null,
    mode: OutputMode,
    extras: RenderExtras,
  ): void {
    const gl = this.gl;
    this.ensureEnv();
    const g = state.glass;
    const L = state.lighting;

    // ---- 1. background layer, with a margin so refraction can see past the edges
    const bgPxScale = quality === 'preview' ? 2 : 1; // half-res background while dragging
    let bgScale = r.scale * bgPxScale;
    const marginScene = Math.min(
      g.distance * 2.5 + g.thickness * 2 + g.slatWidth + g.roughness * 120 + 48,
      Math.max(r.w, r.h) * r.scale,
    );
    let bw = Math.ceil((r.w * r.scale + 2 * marginScene) / bgScale);
    let bh = Math.ceil((r.h * r.scale + 2 * marginScene) / bgScale);
    const cap = Math.min(this.maxTex, 4096);
    if (bw > cap || bh > cap) {
      const k = Math.max(bw, bh) / cap;
      bgScale *= k;
      bw = Math.ceil(bw / k);
      bh = Math.ceil(bh / k);
    }
    const bgOriginX = r.originX - marginScene;
    const bgOriginY = r.originY - marginScene;
    this.bgT = createTarget(gl, bw, bh, { half: this.half, mip: true }, this.bgT);
    bindTarget(gl, this.bgT);
    const bg = this.bgProg.use();
    bg.f('uRes', bw, bh).f('uOrigin', bgOriginX, bgOriginY).f('uScale', bgScale);
    const B = state.background;
    const crop = state.crop;
    bg.f('uBgColor', ...hexToRgb(B.color), B.transparent ? 0 : 1)
      .f('uBgColor2', ...hexToRgb(B.color2))
      .f('uBgColor3', ...hexToRgb(B.color3 ?? B.color2))
      .i('uBgType', BG_TYPE_IDS[B.type] ?? 0)
      .f('uCrop', crop.x, crop.y, crop.w, crop.h)
      .f('uBgGrad', B.angle * DEG, B.cx, B.cy, B.radius);
    this.uploadShapes(state);
    bg.i('uShapeCount', Math.min(state.shapes.length, MAX_SHAPES));
    bg.v4('uShapeA', this.shapeA).v4('uShapeB', this.shapeB).v4('uShapeC', this.shapeC).v4('uShapeD', this.shapeD).v4('uShapeE', this.shapeE).v4('uShapeF', this.shapeF);
    this.rowSlide.fill(0);
    for (let i = 0; i < Math.min(extras.rowSlides.length, MAX_SHAPES); i++) this.rowSlide[i] = extras.rowSlides[i];
    bg.f1v('uRowSlide', this.rowSlide).f('uGlowOffset', ...extras.glowOffsets);
    this.setSlatUniforms(bg, state);
    const lightDir = this.lightDir(state);
    bg.i('uGlassOn', g.enabled ? 1 : 0)
      .f('uLightDir', ...lightDir)
      .f('uDistance', g.distance)
      .f('uIor', g.ior)
      .f('uCaustics', L.caustics)
      .f('uShadow', L.shadow)
      .f('uShadowSoft', L.shadowSoftness);
    this.draw();
    gl.bindTexture(gl.TEXTURE_2D, this.bgT.tex);
    gl.generateMipmap(gl.TEXTURE_2D);

    // ---- 2. glass pass, at ss x the output resolution
    const gw = r.w * ss;
    const gh = r.h * ss;
    this.hdrT = createTarget(gl, gw, gh, { half: this.half }, this.hdrT);
    bindTarget(gl, this.hdrT);
    const gp = this.glassProg.use();
    gp.f('uRes', gw, gh).f('uOrigin', r.originX, r.originY).f('uScale', r.scale / ss);
    gp.tex('uBg', 0, this.bgT.tex)
      .f('uBgOrigin', bgOriginX, bgOriginY)
      .f('uBgSize', bw * bgScale, bh * bgScale)
      .f('uBgMaxLod', Math.floor(Math.log2(Math.max(bw, bh))));
    const envTex = this.customEnv ?? this.envT!.tex;
    const envLevels = this.customEnv ? this.customEnvLevels : Math.floor(Math.log2(1024)) + 1;
    gp.tex('uEnv', 1, envTex)
      .f('uEnvMaxLod', Math.min(envLevels - 1, 7))
      .f('uEnvRot', L.envRotation * DEG)
      .f('uEnvIntensity', L.envIntensity);
    this.setSlatUniforms(gp, state);
    const tint = hexToLinear(g.tint);
    gp.i('uGlassOn', g.enabled ? 1 : 0)
      .f('uIor', g.ior)
      .f('uDispersion', g.dispersion)
      .f('uRoughness', g.roughness)
      .f('uTint', ...tint)
      .f('uTintStrength', g.tintStrength)
      .f('uDistance', g.distance)
      .f('uBevelHighlight', g.bevelHighlight)
      .f('uInnerShadow', g.innerShadow)
      .f('uReflection', g.reflection)
      .f('uSpecular', g.specular)
      .f('uShading', g.shading ?? 0)
      .f('uHighlight', g.highlight ?? 0, g.highlightPos ?? 0.27, Math.max(0.005, g.highlightWidth ?? 0.11), 0)
      .f('uHighlightColor', ...hexToRgb(g.highlightColor ?? '#ffffff'))
      .f('uSeam', g.seam ?? 0, Math.max(0.001, g.seamWidth ?? 0.06))
      .f('uLightDir', ...lightDir)
      .i('uSamples', SAMPLES[quality]);
    this.draw();

    // ---- 3. resolve: tone map, grain, encode
    if (dest) bindTarget(gl, dest);
    else bindTarget(gl, null, r.w, r.h);
    if (dest) gl.viewport(0, 0, r.w, r.h);
    const fp = this.finalProg.use();
    // The resolve pass uses its scene origin only to place the grain, so a
    // grain seed is applied by shifting that origin. Changing the shader
    // instead makes the compiler round differently and alters the stills.
    const grainShift = extras.grainSeed * state.post.grainSize;
    fp.f('uRes', r.w, r.h).f('uOrigin', r.originX + grainShift * 37, r.originY + grainShift * 91).f('uScale', r.scale);
    fp.tex('uSrc', 0, this.hdrT.tex)
      .i('uSS', ss)
      .f('uExposure', state.post.exposure)
      .i('uToneMap', state.post.toneMap === 'aces' ? 1 : 0)
      .f('uGrain', state.post.grain)
      .f('uGrainSize', state.post.grainSize)
      .i('uMode', mode)
      .f('uFlatten', ...hexToRgb(state.background.color));
    this.draw();
  }

  private draw(): void {
    const gl = this.gl;
    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);
    gl.bindVertexArray(this.vao);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  private lightDir(state: StudioState): [number, number, number] {
    const a = state.lighting.lightAngle * DEG;
    const e = state.lighting.lightElevation * DEG;
    return [Math.cos(e) * Math.cos(a), Math.cos(e) * Math.sin(a), Math.sin(e)];
  }

  private setSlatUniforms(p: Program, state: StudioState): void {
    const g = state.glass;
    p.f('uSlatWidth', Math.max(1, g.slatWidth))
      .f('uGap', Math.max(0, g.gap))
      .f('uSlatOffset', g.offset)
      .f('uSlant', Math.max(-75, Math.min(75, g.slant)) * DEG)
      .f('uYaw', Math.max(-85, Math.min(85, g.yaw)) * DEG)
      .f('uArrayRot', g.arrayRotation * DEG)
      .f('uThickness', Math.max(0.5, g.thickness))
      .i('uProfile', PROFILE_IDS[g.profile] ?? 1)
      .f('uCurvature', g.curvature)
      .f('uProfileExp', Math.max(1, Math.min(12, g.profileShape ?? 2)))
      .f('uBevel', g.bevel);
  }

  private uploadShapes(state: StudioState): void {
    const n = Math.min(state.shapes.length, MAX_SHAPES);
    for (let i = 0; i < n; i++) {
      const s = state.shapes[i];
      const o = i * 4;
      const [r, g, b] = hexToRgb(s.color);
      const isBar = s.type !== 'circle';
      const isRows = s.type === 'rows';
      const hw = s.width / 2;
      const hh = isBar ? s.height / 2 : hw;
      const rows = Math.max(1, Math.round(s.rows ?? 7));
      const seg = Math.max(1, s.segment ?? 400);
      const gap = Math.max(0, Math.min(0.95, s.segmentGap ?? 0.03));
      const fill = Math.max(0.01, Math.min(1, s.rowFill ?? 0.56));
      // Corner radius: for rows it is relative to one bar, not the whole block.
      const cornerBase = isRows ? Math.min((seg * (1 - gap)) / 2, (hh / rows) * fill) : Math.min(hw, hh);
      this.shapeA.set([s.x, s.y, s.rotation * DEG, SHAPE_IDS[s.type] ?? 0], o);
      this.shapeB.set([hw, hh, isBar ? s.roundness * cornerBase : hw, s.blur], o);
      this.shapeC.set([r, g, b, s.opacity], o);
      const isCore = s.fill === 'core';
      this.shapeD.set([s.glow, s.glowRadius, isCore ? Math.max(0.01, s.coreSize ?? 0.3) : (s.gradientAngle ?? 0) * DEG, FILL_IDS[s.fill] ?? 0], o);
      this.shapeE.set([...hexToRgb(s.color2 ?? s.color), gap], o);
      this.shapeF.set([rows, seg, s.stagger ?? 0, fill], o);
    }
  }
}
