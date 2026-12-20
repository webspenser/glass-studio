// ============================================================================
// background.frag — the layer *behind* the glass: solid colour, shapes, glows,
// plus the light the glass throws on it (caustics + soft contact shadows).
// Output: linear, premultiplied RGBA into a mip-mapped half-float target that
// the glass pass refracts.
//
// To add a shape type: write an SDF below, add a branch in shapeSDF(), and add
// the id in Renderer.ts (SHAPE_IDS) + hit-testing in ui/interaction.ts.
// ============================================================================

#define MAX_SHAPES 16

// Background fill. Colours are sRGB so gradients blend the way designers expect;
// they are converted to linear after mixing.
uniform vec4 uBgColor;          // sRGB start colour, a = 0 when transparent
uniform vec3 uBgColor2;         // sRGB end colour
uniform int uBgType;            // 0 solid, 1 linear, 2 radial
uniform vec4 uCrop;             // crop rect x, y, w, h (gradients are framed by it)
uniform vec4 uBgGrad;           // angle(rad), cx, cy (0..1 of crop), radius (0..1 of longer side)
uniform int uShapeCount;
uniform vec4 uShapeA[MAX_SHAPES]; // x, y, rotation(rad), type
uniform vec4 uShapeB[MAX_SHAPES]; // halfW, halfH, cornerRadius, blur
uniform vec4 uShapeC[MAX_SHAPES]; // linear rgb, opacity
uniform vec4 uShapeD[MAX_SHAPES]; // glow, glowRadius, gradientAngle(rad), fill (0 solid, 1 linear, 2 core)
uniform vec4 uShapeE[MAX_SHAPES]; // linear rgb of the second gradient colour, -

uniform int uGlassOn;
uniform vec3 uLightDir;       // unit vector toward the key light (scene space, z toward viewer)
uniform float uDistance;      // glass back face -> background plane
uniform float uIor;
uniform float uCaustics;
uniform float uShadow;
uniform float uShadowSoft;

out vec4 fragColor;

// --- Signed distance functions (negative inside) ------------------------------
float sdCircle(vec2 p, float r) { return length(p) - r; }

float sdRoundBox(vec2 p, vec2 halfSize, float r) {
  r = min(r, min(halfSize.x, halfSize.y));
  vec2 q = abs(p) - halfSize + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}

float shapeSDF(int i, vec2 p) {
  vec4 a = uShapeA[i];
  vec4 b = uShapeB[i];
  vec2 lp = rot2(-a.z) * (p - a.xy);
  int type = int(a.w + 0.5);
  if (type == 0) return sdCircle(lp, b.x);
  return sdRoundBox(lp, b.xy, b.z);
}

// Background colour at p (linear, not premultiplied).
vec3 backgroundColor(vec2 p) {
  if (uBgType == 0) return srgbToLinear(uBgColor.rgb);
  vec2 c = uCrop.xy + uBgGrad.yz * uCrop.zw;
  float t;
  if (uBgType == 1) {
    // Linear: 0 at one crop edge, 1 at the opposite edge, along the chosen angle.
    vec2 dir = vec2(cos(uBgGrad.x), sin(uBgGrad.x));
    float extent = abs(dir.x) * uCrop.z + abs(dir.y) * uCrop.w;
    t = 0.5 + dot(p - (uCrop.xy + 0.5 * uCrop.zw), dir) / max(extent, 1e-3);
  } else {
    t = length(p - c) / max(uBgGrad.w * max(uCrop.z, uCrop.w), 1e-3);
  }
  t = clamp(t, 0.0, 1.0);
  t = t * t * (3.0 - 2.0 * t); // smooth ends, no visible "edge" at the stops
  return srgbToLinear(mix(uBgColor.rgb, uBgColor2, t));
}

// Fill colour of shape i at p, given its signed distance d (linear rgb).
vec3 shapeFill(int i, vec2 p, float d) {
  vec4 a = uShapeA[i];
  vec4 b = uShapeB[i];
  vec4 g = uShapeD[i];
  int fill = int(g.w + 0.5);
  if (fill == 0) return uShapeC[i].rgb;
  float t;
  if (fill == 1) {
    vec2 lp = rot2(-a.z) * (p - a.xy);
    vec2 dir = vec2(cos(g.z), sin(g.z));
    float extent = abs(dir.x) * b.x + abs(dir.y) * b.y;
    t = clamp(0.5 + 0.5 * dot(lp, dir) / max(extent, 1e-3), 0.0, 1.0);
  } else {
    // Core: edge colour at the outline, second colour along the centre line.
    float inner = int(a.w + 0.5) == 0 ? b.x : min(b.x, b.y);
    t = clamp(-d / max(inner, 1e-3), 0.0, 1.0);
    t = t * t; // ease-in: a narrow hot core with the edge colour around it
  }
  return mix(uShapeC[i].rgb, uShapeE[i].rgb, t);
}

// --- Light transport through the slats onto this plane -----------------------
// Cylindrical-lens model: a convex reed of radius R focuses at f = R/(ior-1).
// Light leaving the face at u lands at u * (1 - d/f). Concave reeds diverge.
float glassLight(vec2 p) {
  // Follow the light ray from this point back up to the glass.
  vec2 hit = p + uLightDir.xy / max(uLightDir.z, 0.15) * uDistance;
  Slat s = slatAt(hit);
  float px = max(uScale, 0.5);
  float soft = (uShadowSoft + px) / max(2.0 * s.frontHalf, 1.0); // in face units
  float onFace = smoothstep(0.5 + soft, 0.5 - soft, abs(s.u));
  float u = s.u;

  float I = 1.0;
  if (uProfile == 1 || uProfile == 2) {
    float R = 0.5 * uSlatWidth / max(uCurvature, 0.02);
    float f = R / max(uIor - 1.0, 0.05);
    float k = uProfile == 1 ? 1.0 - uDistance / f : 1.0 + uDistance / f;
    float band = max(abs(k) * 0.5, 0.04);
    if (band < 0.5) {
      // Focused: light from the whole face squeezed into a narrow bright line.
      float lit = smoothstep(band + soft, band - soft, abs(u));
      I = lit / (2.0 * band);
    } else {
      // Defocused: neighbouring reeds overlap, leaving a gentle ripple.
      I = 1.0 + (0.45 / abs(k)) * cos(TAU * u) * (uProfile == 1 ? 1.0 : -1.0);
    }
    I = mix(1.0, min(I, 6.0), clamp(uCurvature * 1.2, 0.0, 1.0));
  }
  // Fresnel loss / scattering at edges -> soft dark lines under every edge.
  float edge = smoothstep(0.5 - 0.12 - soft, 0.5 + soft, abs(u));
  float shadow = uShadow * (0.25 + 0.75 * edge);
  float glassI = mix(1.0, I, uCaustics) * (1.0 - shadow);
  return mix(1.0, glassI, onFace);
}

void main() {
  vec2 p = scenePos();
  float px = uScale;
  vec4 col = vec4(backgroundColor(p) * uBgColor.a, uBgColor.a); // premultiplied

  vec3 glow = vec3(0.0);
  float glowA = 0.0;
  for (int i = 0; i < MAX_SHAPES; i++) {
    if (i >= uShapeCount) break;
    float d = shapeSDF(i, p);
    vec4 b = uShapeB[i];
    vec4 c = uShapeC[i];
    vec4 g = uShapeD[i];
    float soft = max(b.w, px * 0.75);
    float cov = smoothstep(soft, -soft, d) * c.a;
    // "over" composite in premultiplied space
    vec3 fillCol = shapeFill(i, p, d);
    col = vec4(fillCol * cov, cov) + col * (1.0 - cov);
    if (g.x > 0.0) {
      // Gaussian halo: fades to nothing by ~2 radii (an exponential tail tints everything).
      float dd = max(d, 0.0) / max(g.y, 1.0);
      float e = g.x * exp(-dd * dd * 2.0) * (1.0 - cov) * c.a;
      glow += c.rgb * e;
      glowA += e;
    }
  }
  col.rgb += glow;
  col.a = clamp(col.a + glowA * 0.6, 0.0, 1.0);

  if (uGlassOn == 1) col.rgb *= glassLight(p);
  fragColor = col;
}
