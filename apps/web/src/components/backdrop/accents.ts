import type { DitherMatrix } from "@/lib/dither/matrices";
import type { DitherPalette } from "@/lib/dither/tokens";

export interface DitherAccentSpec {
  readonly field: string;
  readonly palette: DitherPalette;
  readonly matrix: DitherMatrix;
  readonly cell: number;
  readonly speed: number;
  readonly fps: number;
  readonly stillTime: number;
}

const DUSK: DitherPalette = [
  "--color-canvas",
  "oklch(0.42 0.15 288)",
  "oklch(0.58 0.2 330)",
  "oklch(0.7 0.18 30)",
  "oklch(0.86 0.14 78)",
];

export const HORIZON_ACCENT: DitherAccentSpec = {
  cell: 3,
  fps: 12,
  matrix: "bayer4",
  palette: DUSK,
  speed: 0.6,
  stillTime: 4,
  field: `
float field(vec2 uv, vec2 res, float t) {
  float aspect = res.x / res.y;
  vec2 p = vec2((uv.x - 0.5) * aspect, uv.y);
  float horizon = 0.36;
  vec2 sun = vec2(aspect * 0.16, horizon + 0.12);
  float glow = exp(-length((p - sun) * vec2(0.5, 1.1)) * 2.6);
  float sky = smoothstep(1.1, horizon, uv.y);

  if (uv.y >= horizon) {
    float disk = smoothstep(0.205, 0.195, length(p - sun));
    float slit = step(0.62, fract((sun.y - p.y) * 16.0)) * step(p.y, sun.y - 0.02);
    float cloud = smoothstep(0.55, 0.8, fbm(vec2(p.x * 1.6 + t * 0.03, uv.y * 7.0)));
    float tone = sky * 0.5 + glow * 0.4 - cloud * 0.18 * sky;
    return mix(tone, 1.0, disk * (1.0 - slit));
  }

  float depth = horizon - uv.y;
  float swell = snoise(vec2(p.x * 2.2, uv.y * 36.0 - t * 0.5)) * 0.5 + 0.5;
  float lane = exp(-abs(p.x - sun.x) * (5.0 + depth * 18.0));
  float band = step(0.5, fract(uv.y * 26.0 + swell * 0.8));
  return clamp(0.42 - depth * 1.1 + lane * band * 0.62 + swell * 0.08, 0.0, 1.0);
}
`,
};

export const HALO_ACCENT: DitherAccentSpec = {
  cell: 3,
  fps: 24,
  matrix: "bayer8",
  palette: ["--color-canvas", "oklch(0.4 0.14 286)", "oklch(0.56 0.19 318)"],
  speed: 0.5,
  stillTime: 6,
  field: `
float field(vec2 uv, vec2 res, float t) {
  vec2 p = (uv - vec2(0.5, 0.62)) * vec2(res.x / res.y, 1.35);
  float r = length(p);
  float glow = exp(-r * 4.6);
  float rings = 0.5 + 0.5 * sin(r * 30.0 - t * 1.1);
  float drift = fbm(p * 2.4 + vec2(t * 0.05, -t * 0.03));
  return clamp(glow * (0.5 + rings * 0.2 + drift * 0.15) - 0.05, 0.0, 0.62);
}
`,
};
