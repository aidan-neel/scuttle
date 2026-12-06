import { BACKDROP_KIT } from "@/components/backdrop/fields/kit";
import type { DitherPreset } from "@/components/backdrop/fields/kit";

const FIELD = `${BACKDROP_KIT}
float field(vec2 uv, vec2 res, float t) {
  float aspect = res.x / res.y;
  float x = (uv.x - 0.5) * aspect * auroraScale;
  float light = 0.0;
  for (int i = 0; i < 3; i++) {
    float fi = float(i);
    float depth = fi / 2.0;
    float edge = auroraHeight + fi * auroraSpread
      + 0.11 * auroraSway * snoise(vec2(x * 0.55 + fi * 3.1, t * 0.035 + fi * 1.7))
      + 0.03 * snoise(vec2(x * 2.1 - fi * 1.3, t * 0.07 + fi));
    float above = uv.y - edge;
    float rise = exp(-above * auroraDecay * (1.0 + fi * 0.4));
    float curtain = above > 0.0 ? rise : exp(above * 48.0);

    float bend = snoise(vec2(x * 0.8, t * 0.03 + fi)) * (0.25 + 0.35 * auroraSway);
    float rx = (x + bend) * auroraRays;
    float rays = mix(0.2, 1.0, smoothstep(0.25, 0.75, fbm(vec2(rx + fi * 9.0, t * 0.045 + fi))));
    rays *= 0.75 + 0.25 * snoise(vec2(rx * 3.2, fi * 4.0 + t * 0.02));
    float patch = mix(0.3, 1.0, smoothstep(0.25, 0.7, fbm(vec2(x * 0.45 + fi * 5.0, t * 0.02 + fi * 2.0))));
    float rim = exp(-abs(above) * 34.0) * auroraGlow;
    float haze = above > 0.0 ? exp(-above * 9.0) * 0.05 : exp(above * 14.0) * 0.05;
    light += (curtain * rays + rim * (0.5 + 0.5 * rays) + haze) * patch * mix(1.0, 0.5, depth);
  }
  float tone = (1.0 - exp(-light * 1.25)) * auroraIntensity;
  return bd_finish(tone, uv, res);
}
`;

const COLOR_FIELD = `
vec4 colorField(vec2 uv, vec2 res, float t) {
  float lift = smoothstep(auroraHeight - 0.04, auroraHeight + 0.42, uv.y);
  float drift = 0.12 * snoise(vec2(uv.x * 2.4, t * 0.02));
  return paletteColor(clamp(lift + drift, 0.0, 1.0));
}
`;

export const AURORA: DitherPreset = {
  cell: 2,
  colorField: COLOR_FIELD,
  field: FIELD,
  id: "aurora",
  inks: {
    dark: [
      "transparent",
      "oklch(0.78 0.14 168)",
      "oklch(0.7 0.12 205)",
      "oklch(0.62 0.15 268)",
      "oklch(0.56 0.16 300)",
    ],
    light: [
      "transparent",
      "oklch(0.66 0.13 172)",
      "oklch(0.62 0.13 215)",
      "oklch(0.56 0.17 272)",
      "oklch(0.55 0.19 305)",
    ],
  },
  matrix: "bayer8",
  name: "Aurora",
  stillTime: 18,
  uniforms: {
    auroraDecay: 9,
    auroraGlow: 0.9,
    auroraHeight: 0.12,
    auroraIntensity: 0.75,
    auroraRays: 8,
    auroraScale: 0.9,
    auroraSpread: 0.09,
    auroraSway: 1.1,
  },
};
