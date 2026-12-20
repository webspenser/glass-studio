// ============================================================================
// slats.glsl — geometry of the glass slat array (shared by the background
// pass, for caustics/shadows, and the glass pass, for refraction).
//
// Each slat is a glass bar of width W and thickness T. The array is:
//   1. rotated in the image plane by uArrayRot,
//   2. sheared ("slanted") by uSlant so the bars lean,
//   3. each bar is rotated around its own long axis by uYaw (venetian blind).
//
// To add a new glass profile: add a branch to profileNormalX() and
// profilePath(), and a new id in Renderer.ts (PROFILE_IDS).
// ============================================================================

uniform float uSlatWidth;   // W, scene units (measured perpendicular to the bar)
uniform float uGap;         // spacing between bars
uniform float uSlatOffset;  // phase shift of the array
uniform float uSlant;       // radians
uniform float uYaw;         // radians
uniform float uArrayRot;    // radians
uniform float uThickness;   // T
uniform int   uProfile;     // 0 flat, 1 convex (reeded), 2 concave (fluted)
uniform float uCurvature;   // 0..1
uniform float uProfileExp;  // reed cross-section superellipse exponent: <2 pointed, 2 round, >2 flat-top
uniform float uBevel;       // fraction of the face width

struct Slat {
  float x;          // coordinate across the cell, cell centre = 0 (scene units)
  float cell;       // integer index of the cell
  float u;          // -0.5..0.5 across the visible front face (may exceed: not on face)
  float frontHalf;  // half the projected front-face width
  float frontC;     // projected centre of the front face
  float sideA;      // projected side-face range [sideA, sideB]
  float sideB;
  float sideSign;   // which side face is visible: +1 right, -1 left, 0 none
  vec2 across;      // unit vector (scene space) pointing across the bars
};

Slat slatAt(vec2 p) {
  Slat s;
  // Into array space: undo array rotation, then undo the slant shear.
  vec2 q = rot2(-uArrayRot) * p;
  float cs = cos(uSlant), sn = sin(uSlant);
  // Perpendicular distance across the slanted bars.
  float xp = (q.x - q.y * tan(uSlant)) * cs - uSlatOffset;
  float period = max(uSlatWidth + uGap, 1e-3);
  s.cell = floor(xp / period + 0.5);
  s.x = xp - s.cell * period;
  s.across = rot2(uArrayRot) * vec2(cs, -sn);

  float c = cos(uYaw), si = sin(uYaw);
  float W = uSlatWidth, T = uThickness;
  s.frontC = 0.5 * T * si;
  s.frontHalf = max(0.5 * W * abs(c), 1e-3);
  s.u = (s.x - s.frontC) / (2.0 * s.frontHalf);
  // Visible side face (the one rotated towards the viewer).
  s.sideSign = abs(si) < 1e-4 ? 0.0 : -sign(si);
  float e = s.sideSign * 0.5 * W * c;           // outer front edge position
  float a = e + 0.5 * T * si;                   // front corner
  float b = e - 0.5 * T * si;                   // back corner
  s.sideA = min(a, b);
  s.sideB = max(a, b);
  return s;
}

// Reed cross-section: a superellipse |X|^p + |Z|^p = 1 across the face
// (X = 2u, -1..1). p = 2 is a semicircle; larger p flattens the top and pushes
// all the curvature into tight shoulders near the edges, which is what turns
// reflections into thin, sharp specular lines; p < 2 makes a pointed ridge.
float reedHeight(float u) {
  float X = min(abs(2.0 * u), 1.0);
  return pow(max(1.0 - pow(X, uProfileExp), 0.0), 1.0 / uProfileExp);
}

// x component of the unit surface normal of the reed (full depth).
// For p = 2 this is exactly 2u, i.e. the original circular reed.
float reedNormalX(float u) {
  float p = uProfileExp;
  float X = clamp(abs(2.0 * u), 0.0, 0.9999);
  float slope = pow(X, p - 1.0) * pow(max(1.0 - pow(X, p), 1e-6), 1.0 / p - 1.0); // |dZ/dX|
  return sign(u) * slope / sqrt(1.0 + slope * slope);
}

// x component of the front-face normal in slat-local space (before yaw).
// The face is curved only across the bar, never along it.
float profileNormalX(float u) {
  float k = clamp(uCurvature, 0.0, 0.985);
  float nx = 0.0;
  if (uProfile == 1) nx = reedNormalX(u) * k;        // convex: reed
  else if (uProfile == 2) nx = -reedNormalX(u) * k;  // concave: scooped flute
  // Edge bevel: tilt the normal outward close to the edges.
  float edge = 0.5 - abs(u);
  if (uBevel > 0.0) {
    float t = 1.0 - clamp(edge / uBevel, 0.0, 1.0);
    nx += sign(u) * t * t * 0.85;
  }
  return clamp(nx, -0.985, 0.985);
}

// Glass path length through the face at u (for absorption + refraction shift).
float profilePath(float u) {
  float r = 0.5 * uSlatWidth * uCurvature;
  float dome = reedHeight(u);
  if (uProfile == 1) return uThickness + 0.5 * r * dome;
  if (uProfile == 2) return uThickness + 0.5 * r * (1.0 - dome);
  return uThickness;
}

// Bevel weight 0..1 at u (1 = right on the edge).
float bevelWeight(float u) {
  if (uBevel <= 0.0) return 0.0;
  float t = 1.0 - clamp((0.5 - abs(u)) / uBevel, 0.0, 1.0);
  return t * t;
}

// Rotate a slat-local normal (x across, z toward viewer) into scene space.
vec3 slatToScene(vec2 nLocalXZ, vec2 across) {
  float c = cos(uYaw), si = sin(uYaw);
  float x = nLocalXZ.x * c + nLocalXZ.y * si;
  float z = -nLocalXZ.x * si + nLocalXZ.y * c;
  return normalize(vec3(across * x, z));
}
