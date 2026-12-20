// ============================================================================
// glass.frag — the slats themselves. For every pixel we work out which bar /
// face it sees, build the surface normal from the glass profile, and then:
//
//   * refract the view ray through the front face and the flat back face
//     (Snell's law, per-wavelength IOR => chromatic dispersion),
//   * sample the background render target at the displaced point, using a
//     Vogel-disc of taps + mip LOD for frosted / rough glass,
//   * attenuate by Beer-Lambert absorption along the path (tint + thickness),
//   * add Fresnel-weighted reflection of the HDR environment, a GGX key-light
//     highlight, bevel highlights and inner edge shadows.
//
// The camera is orthographic, looking down -z. Scene space is y-down.
// Output: linear HDR, premultiplied alpha.
// ============================================================================

uniform sampler2D uBg;       // background layer (premultiplied linear, mipmapped)
uniform vec2 uBgOrigin;      // scene position of the bg texture's top-left
uniform vec2 uBgSize;        // scene size covered by the bg texture
uniform float uBgMaxLod;
uniform sampler2D uEnv;      // equirectangular HDR environment (mipmapped)
uniform float uEnvMaxLod;
uniform float uEnvRot;       // radians
uniform float uEnvIntensity;

uniform int uGlassOn;
uniform float uIor;
uniform float uDispersion;
uniform float uRoughness;
uniform vec3 uTint;          // linear
uniform float uTintStrength;
uniform float uDistance;
uniform float uBevelHighlight;
uniform float uInnerShadow;
uniform float uReflection;
uniform float uSpecular;
uniform float uShading;      // 0..1 artistic cylinder shading of the transmitted image
uniform vec4 uHighlight;     // strength, position (-0.5..0.5), width (fraction of the reed), -
uniform vec3 uHighlightColor; // sRGB
uniform vec2 uSeam;          // strength 0..1 (perceptual), width (fraction of the reed, per side)
uniform vec3 uLightDir;
uniform int uSamples;        // spectral x blur taps (quality knob)

out vec4 fragColor;

const vec3 V = vec3(0.0, 0.0, 1.0); // toward the viewer

vec4 sampleBg(vec2 scene, float lod) {
  vec2 uv = (scene - uBgOrigin) / uBgSize;
  uv.y = 1.0 - uv.y;
  return textureLod(uBg, uv, lod);
}

vec3 sampleEnv(vec3 dir, float lod) {
  // scene y is down; the environment's "up" is -y.
  vec3 d = normalize(vec3(dir.x, -dir.y, dir.z));
  float az = atan(d.x, d.z) + uEnvRot;
  vec2 uv = vec2(fract(az / TAU + 0.5), acos(clamp(d.y, -1.0, 1.0)) / PI);
  uv.y = 1.0 - uv.y;
  return textureLod(uEnv, uv, lod).rgb * uEnvIntensity;
}

// Smooth spectral response for "wavelength" t in 0 (red) .. 1 (violet).
vec3 spectrum(float t) {
  return clamp(vec3(1.0 - abs(t - 0.12) / 0.38,
                    1.0 - abs(t - 0.5) / 0.32,
                    1.0 - abs(t - 0.88) / 0.38), 0.0, 1.0);
}

// GGX / Trowbridge-Reitz specular lobe (normalised, no Fresnel).
float ggx(vec3 n, vec3 l, float rough) {
  vec3 h = normalize(l + V);
  float a = max(rough * rough, 0.002);
  float a2 = a * a;
  float nh = max(dot(n, h), 0.0);
  float d = nh * nh * (a2 - 1.0) + 1.0;
  return a2 / (PI * d * d) * max(dot(n, l), 0.0);
}

float fresnel(float cosT, float ior) {
  float f0 = pow((ior - 1.0) / (ior + 1.0), 2.0);
  return f0 + (1.0 - f0) * pow(1.0 - clamp(cosT, 0.0, 1.0), 5.0);
}

// Refract the view ray through front face nF and back face nB; return the
// scene-space displacement where it lands on the background plane.
// .z = 1 if total internal reflection happened at the back face.
vec3 refractOffset(vec3 nF, vec3 nB, float ior, float path) {
  vec3 I = -V;
  vec3 t1 = refract(I, nF, 1.0 / ior);
  vec2 off = t1.xy / max(-t1.z, 0.08) * path;
  vec3 t2 = refract(t1, nB, ior);
  float tir = 0.0;
  if (dot(t2, t2) < 1e-6) { t2 = reflect(t1, nB); t2.z = -abs(t2.z); tir = 1.0; }
  off += t2.xy / max(-t2.z, 0.08) * uDistance;
  return vec3(off, tir);
}

// Sum of N taps: dispersion (spectral IOR) and frosting (disc blur) share the
// same loop so quality scales with a single sample count.
vec4 transmit(vec2 p, vec3 nF, vec3 nB, float path, float extraBlur, out float tirFrac) {
  float N = float(uSamples);
  float jitter = hashLattice(gl_FragCoord.xy) * TAU; // white noise: IGN shows diagonal hatching here
  // Blur radius grows with roughness and with how far light travels after the glass.
  float radius = uRoughness * (0.35 * path + 0.6 * uDistance + 18.0) + extraBlur;
  float texelScene = uBgSize.x / float(textureSize(uBg, 0).x);
  float lod = radius > 0.0 ? clamp(log2(max(radius / texelScene * 3.0 / sqrt(N), 1.0)), 0.0, uBgMaxLod) : 0.0;
  lod += uRoughness * 1.5; // frosting also loses fine detail

  vec3 acc = vec3(0.0);
  vec3 wsum = vec3(0.0);
  float aacc = 0.0;
  tirFrac = 0.0;
  for (int i = 0; i < 64; i++) {
    if (i >= uSamples) break;
    float fi = float(i);
    float t = fract((fi + 0.5) * 0.61803398875); // scrambled wavelength
    float ior = uIor + uDispersion * (t - 0.5) * 2.0;
    vec3 ro = refractOffset(nF, nB, ior, path);
    float r = radius * sqrt((fi + 0.5) / N);
    float th = fi * 2.39996323 + jitter;
    vec2 tap = p + ro.xy + r * vec2(cos(th), sin(th));
    vec4 s = sampleBg(tap, lod);
    vec3 w = spectrum(t);
    acc += s.rgb * w;
    aacc += s.a;
    wsum += w;
    tirFrac += ro.z;
  }
  tirFrac /= N;
  return vec4(acc / max(wsum, vec3(1e-4)), aacc / N);
}

void main() {
  vec2 p = scenePos();
  vec4 bg = sampleBg(p, 0.0);
  if (uGlassOn == 0) { fragColor = bg; return; }

  Slat s = slatAt(p);
  float px = uScale;
  float faceW = 2.0 * s.frontHalf;
  // Analytic anti-aliasing of face edges.
  float faceCov = clamp((s.frontHalf - abs(s.x - s.frontC)) / px + 0.5, 0.0, 1.0);
  float sideCov = s.sideSign == 0.0 ? 0.0 :
      clamp(min(s.x - s.sideA, s.sideB - s.x) / px + 0.5, 0.0, 1.0) * (1.0 - faceCov);
  if (faceCov + sideCov <= 0.0) { fragColor = bg; return; }

  vec3 L = normalize(uLightDir);
  vec3 tint = pow(max(uTint, vec3(1e-3)), vec3(uTintStrength));
  vec4 result = vec4(0.0);

  // ----------------------------------------------------------------- front face
  if (faceCov > 0.0) {
    float u = clamp(s.u, -0.5, 0.5);
    float nx = profileNormalX(u);
    vec3 nF = slatToScene(vec2(nx, sqrt(1.0 - nx * nx)), s.across);
    vec3 nB = slatToScene(vec2(0.0, 1.0), s.across);
    float path = profilePath(u);

    float tir;
    vec4 refr = transmit(p, nF, nB, path, 0.0, tir);

    // Beer-Lambert: tint^(strength * pathLength / thickness); grazing rays travel further.
    float cosIn = max(dot(nF, V), 0.15);
    vec3 absorb = pow(tint, vec3(path / max(uThickness, 1.0) / cosIn));
    float bev = bevelWeight(u);
    float edgeShadow = 1.0 - uInnerShadow * (0.6 * bev + 0.4 * smoothstep(0.3, 0.5, abs(u)));
    // Face shading: not physical for pure transmission, but it is how fluted
    // glass reads in product photography — the side of each reed facing the
    // key light glows, the far side falls into shadow.
    vec3 Ls = normalize(vec3(L.xy, 0.35));
    float facingL = dot(nF, Ls);
    edgeShadow *= mix(1.0, smoothstep(-0.55, 0.75, facingL) * 1.25, uShading);

    float F = fresnel(dot(nF, V), uIor);
    float rough = clamp(uRoughness, 0.02, 1.0);
    vec3 R = reflect(-V, nF);
    vec3 env = sampleEnv(R, rough * uEnvMaxLod);
    vec3 envTIR = sampleEnv(refract(-V, nF, 1.0 / uIor), uEnvMaxLod * 0.6) * 0.35;

    vec3 col = refr.rgb * absorb * edgeShadow * (1.0 - F) * (1.0 - tir) + envTIR * tir * absorb;
    vec3 refl = env * F * uReflection;
    vec3 spec = vec3(ggx(nF, L, mix(0.08, 0.6, rough))) * uSpecular * F * 4.0;
    // Bevels catch light on the side facing the key light.
    float facing = 0.5 + 0.5 * dot(normalize(nF.xy + 1e-5), normalize(L.xy + 1e-5));
    vec3 bevelHl = vec3(bev * uBevelHighlight * facing * 0.9);
    col += refl + spec + bevelHl;

    // Highlight stripe: a bright line at a fixed place on the reed, scaled by
    // how bright the scene is straight behind it (unrefracted). Not physical,
    // but it draws the real outline of a bright shape across the reeds.
    vec3 stripe = vec3(0.0);
    if (uHighlight.x > 0.0) {
      float hu = (u - uHighlight.y) / max(uHighlight.z, 1e-3);
      float behind = luma(linearToSrgb(bg.rgb));
      // Added in sRGB space, so the strength reads the same on dark and light grounds.
      vec3 add = uHighlightColor * exp(-hu * hu * 2.0) * uHighlight.x * (0.06 + 0.9 * behind);
      vec3 lit = srgbToLinear(linearToSrgb(col) + add);
      stripe = lit - col;
      col = lit;
    }
    // Seam: a dark groove at the outer edge of each reed. The strength is
    // perceptual (sRGB), hence the 2.2 power in linear light.
    if (uSeam.x > 0.0) {
      float sg = smoothstep(0.5 - uSeam.y, 0.5, abs(u));
      col *= pow(1.0 - uSeam.x * sg, 2.2);
    }

    // Alpha (only visible when the background is transparent). Light the glass
    // adds is premultiplied "light": its alpha is its luminance, so reflections
    // export as white sheen. Tint + frost add a faint coloured haze.
    float clear = 1.0 - refr.a;
    float hazeA = clear * clamp(uTintStrength * 0.12 + uRoughness * 0.15, 0.0, 0.5);
    col += uTint * hazeA;
    float lightA = clear * clamp(luma(refl + spec + bevelHl + stripe), 0.0, 1.0);
    float a = clamp(refr.a + hazeA + lightA, 0.0, 1.0);
    result += vec4(col, a) * faceCov;
  }

  // ----------------------------------------------------------------- side face
  if (sideCov > 0.0) {
    // Looking into the glass edge: long path through the bar => dense tint,
    // strongly displaced and blurred background, plus a crisp Fresnel sheen.
    vec3 nS = normalize(vec3(s.across * (s.sideSign * cos(uYaw)), abs(sin(uYaw))));
    vec3 nB = slatToScene(vec2(0.0, 1.0), s.across);
    float tir;
    vec4 refr = transmit(p, nS, nB, uSlatWidth, uSlatWidth * 0.25, tir);
    vec3 absorb = pow(tint, vec3(2.0 + uSlatWidth / max(uThickness, 1.0)));
    float F = fresnel(dot(nS, V), uIor);
    vec3 env = sampleEnv(reflect(-V, nS), 0.3 * uEnvMaxLod);
    vec3 col = refr.rgb * absorb * 0.55 * (1.0 - F) + env * F * uReflection * 1.3;
    vec3 edgeTint = uTint * 0.25;
    float edgeA = (1.0 - refr.a) * 0.3;
    col += edgeTint * edgeA;
    float a = clamp(refr.a + edgeA + (1.0 - refr.a) * luma(env * F * uReflection), 0.0, 1.0);
    result += vec4(col, a) * sideCov;
  }

  // Gap pixels (and AA fringes) show the plain background.
  float cov = faceCov + sideCov;
  fragColor = result + bg * (1.0 - cov);
}
