// ============================================================================
// final.frag — HDR -> display. Supersample resolve (box filter over SS x SS
// texels, tone-mapping each sub-sample before averaging so bright highlights
// anti-alias cleanly), exposure, optional ACES, film grain, sRGB encode, dither.
//
// uMode: 0 = premultiplied (on-screen canvas)
//        1 = straight alpha (PNG / WebP export)
//        2 = flattened onto uFlatten colour, alpha 1 (JPEG export)
// ============================================================================

uniform sampler2D uSrc;      // linear HDR, premultiplied
uniform int uSS;
uniform float uExposure;
uniform int uToneMap;        // 0 none, 1 ACES
uniform float uGrain;
uniform float uGrainSize;    // scene units
uniform int uMode;
uniform vec3 uFlatten;       // sRGB 0..1

out vec4 fragColor;

// Stephen Hill's fitted ACES (RRT+ODT), input/output linear sRGB.
vec3 aces(vec3 color) {
  const mat3 inM = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  const mat3 outM = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  vec3 v = inM * color;
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return clamp(outM * (a / b), 0.0, 1.0);
}

// Value noise in scene space so grain looks the same in preview and export.
float vnoise(vec2 p) {
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hashLattice(i), b = hashLattice(i + vec2(1, 0)), c = hashLattice(i + vec2(0, 1)), d = hashLattice(i + vec2(1, 1));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

void main() {
  ivec2 base = ivec2(gl_FragCoord.xy) * uSS;
  vec4 acc = vec4(0.0);
  float expo = exp2(uExposure);
  for (int y = 0; y < 4; y++) {
    if (y >= uSS) break;
    for (int x = 0; x < 4; x++) {
      if (x >= uSS) break;
      vec4 c = texelFetch(uSrc, base + ivec2(x, y), 0);
      float a = clamp(c.a, 0.0, 1.0);
      vec3 straight = a > 1e-5 ? c.rgb / a : vec3(0.0);
      straight *= expo;
      straight = uToneMap == 1 ? aces(straight) : clamp(straight, 0.0, 1.0);
      acc += vec4(linearToSrgb(straight) * a, a);
    }
  }
  acc /= float(uSS * uSS);

  vec3 rgb = acc.a > 1e-5 ? acc.rgb / acc.a : vec3(0.0);
  if (uGrain > 0.0) {
    vec2 sp = scenePos() / max(uGrainSize, 0.05);
    float n = vnoise(sp) + vnoise(sp * 1.93 + 17.1) * 0.5 - 0.75;
    // Grain is strongest in the mid-tones, like film.
    float m = 4.0 * luma(rgb) * (1.0 - luma(rgb)) * 0.7 + 0.3;
    rgb += n * uGrain * m;
  }
  // Triangular dither to hide 8-bit banding in smooth gradients/glows.
  rgb += (hashLattice(gl_FragCoord.xy) + hashLattice(gl_FragCoord.xy + 7919.0) - 1.0) / 255.0;
  rgb = clamp(rgb, 0.0, 1.0);

  if (uMode == 0) fragColor = vec4(rgb * acc.a, acc.a);
  else if (uMode == 1) fragColor = vec4(rgb, acc.a);
  else fragColor = vec4(mix(uFlatten, rgb, acc.a), 1.0);
}
