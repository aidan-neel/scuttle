import type { DitherUniforms } from "@/lib/dither/shader";

// Restored from the Caustic Ripples preset Home used before #82
// (50fdb52b~1:apps/web/src/components/dithercn/dither-presets.ts), at the
// strength Home gave it in d72565ce. The reveal ramp is gone: for a still
// frame it was exactly 1.
const FIELD = `
float field(vec2 uv, vec2 res, float t) {
  float aspect = res.x / max(res.y, 1.0);
  vec2 p = vec2((uv.x - 0.5) * aspect, uv.y - 0.5);

  vec2 warp = vec2(
    snoise(p * 1.2 + vec2(t * 0.22, -t * 0.16)),
    snoise(p * 1.2 + vec2(-t * 0.18 + 4.1, t * 0.2))
  ) * 0.065;
  vec2 q = p + warp;

  vec2 c1 = vec2(0.42 * cos(t * 0.42), 0.24 * sin(t * 0.56));
  vec2 c2 = vec2(-0.46 * sin(t * 0.36 + 1.1), 0.26 * cos(t * 0.48));
  vec2 c3 = vec2(0.24 * sin(t * 0.52 - 0.8), -0.28 * cos(t * 0.38 + 0.6));

  float d1 = length(q - c1);
  float d2 = length(q - c2);
  float d3 = length(q - c3);

  float r1 = 0.5 + 0.5 * sin(d1 * 22.0 - t * 2.7);
  float r2 = 0.5 + 0.5 * sin(d2 * 18.0 - t * 2.25 + 1.5);
  float r3 = 0.5 + 0.5 * sin(d3 * 25.0 - t * 3.1 + 3.1);

  float w1 = r1 * r1 * exp(-d1 * 0.95);
  float w2 = r2 * r2 * exp(-d2 * 0.92);
  float w3 = r3 * r3 * exp(-d3 * 1.05);

  float rings = (w1 + w2 + w3) * 0.72;
  float cross = (w1 * w2 + w2 * w3 + w3 * w1) * 1.1;
  float caustic = rings + cross;
  float vignette = exp(-dot(p, p) * 0.48);

  return rippleIntensity * caustic * (0.44 + 0.56 * vignette);
}
`;

export const CAUSTIC_RIPPLES = {
  cell: 2,
  field: FIELD,
  id: "caustic-ripples",
  matrix: "bayer4",
  // Moments where the ripples break into scattered soft blobs. Others draw
  // whole rings that circle the logo.
  stillMoments: [8, 11, 20, 23, 44, 47],
  uniforms: { rippleIntensity: 0.48 } satisfies DitherUniforms,
} as const;
