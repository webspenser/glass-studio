// ============================================================================
// env.frag — procedural HDR "photo studio" environment, rendered once into an
// equirectangular half-float texture (then mip-mapped for rough reflections).
// Vertical bars reflect the horizon band, so the softboxes sit around it.
// Replace at runtime with a real .hdr via the "Load HDR" button.
// ============================================================================

out vec4 fragColor;

// Soft-edged rectangle in (azimuth, elevation) space, angles in radians.
float softbox(vec2 ae, vec2 center, vec2 halfSize, float feather) {
  vec2 d = abs(vec2(atan(sin(ae.x - center.x), cos(ae.x - center.x)), ae.y - center.y)) - halfSize;
  float dist = length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
  return 1.0 - smoothstep(-feather, feather, dist);
}

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  float az = (uv.x - 0.5) * TAU;          // -PI..PI, 0 = +z (toward the viewer)
  float el = (uv.y - 0.5) * PI;           // -PI/2 (down) .. PI/2 (up)
  vec2 ae = vec2(az, el);

  // Base: dim cool ceiling, darker warm floor.
  vec3 col = mix(vec3(0.020, 0.018, 0.016), vec3(0.09, 0.10, 0.12), smoothstep(-0.4, 0.8, el));
  // Tall strip lights: on vertical reeds each one becomes a crisp highlight line.
  col += vec3(1.00, 0.97, 0.92) * 9.0 * softbox(ae, vec2(-0.75, 0.10), vec2(0.07, 0.80), 0.04); // key
  col += vec3(0.90, 0.95, 1.00) * 4.0 * softbox(ae, vec2(0.95, 0.05), vec2(0.04, 0.80), 0.03);  // fill
  col += vec3(1.00) * 3.5 * softbox(ae, vec2(2.55, 0.10), vec2(0.05, 0.70), 0.03);              // rim R
  col += vec3(1.00) * 3.5 * softbox(ae, vec2(-2.55, 0.10), vec2(0.05, 0.70), 0.03);             // rim L
  col += vec3(1.00) * 2.0 * softbox(ae, vec2(0.00, 1.25), vec2(1.40, 0.18), 0.10);              // ceiling panel
  // A faint bounce card ahead keeps flat glass from reading as a black mirror.
  col += vec3(0.5) * 0.12 * softbox(ae, vec2(0.25, -0.05), vec2(0.45, 0.35), 0.25);
  fragColor = vec4(col, 1.0);
}
