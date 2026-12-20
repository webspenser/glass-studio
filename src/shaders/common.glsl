// ============================================================================
// common.glsl — shared helpers, prepended to every fragment shader.
// ============================================================================
precision highp float;
precision highp int;

#define PI 3.14159265359
#define TAU 6.28318530718

// --- Output-space mapping ---------------------------------------------------
// Every pass renders some rectangle of the (infinite) scene plane. The scene
// uses y-down coordinates (like the DOM). uOrigin is the scene position of the
// top-left corner of the render target, uScale is scene units per pixel.
uniform vec2 uRes;
uniform vec2 uOrigin;
uniform float uScale;

vec2 scenePos() {
  return uOrigin + vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y) * uScale;
}

mat2 rot2(float a) {
  float c = cos(a), s = sin(a);
  return mat2(c, s, -s, c); // column-major: rotates a vector by +a
}

// --- Colour ------------------------------------------------------------------
vec3 srgbToLinear(vec3 c) {
  return mix(c / 12.92, pow((c + 0.055) / 1.055, vec3(2.4)), step(0.04045, c));
}
vec3 linearToSrgb(vec3 c) {
  c = max(c, 0.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

// --- Noise -------------------------------------------------------------------
float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
// High-quality integer hash (PCG) for lattice noise — float hashes show diagonal patterns.
uint pcg(uint v) {
  uint state = v * 747796405u + 2891336453u;
  uint word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}
float hashLattice(vec2 p) {
  uvec2 q = uvec2(ivec2(floor(p)) + 1048576);
  return float(pcg(q.x + pcg(q.y))) * (1.0 / 4294967295.0);
}
// Interleaved gradient noise — good per-pixel jitter for sample rotation.
float ign(vec2 fc) { return fract(52.9829189 * fract(dot(fc, vec2(0.06711056, 0.00583715)))); }
