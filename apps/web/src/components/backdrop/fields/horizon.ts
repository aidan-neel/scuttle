import { BACKDROP_KIT } from "@/components/backdrop/fields/kit";
import type { DitherPreset } from "@/components/backdrop/fields/kit";

const FIELD = `${BACKDROP_KIT}
float hz_edge(vec2 uv, vec2 res) {
  vec2 p = vec2((uv.x - 0.5) * res.x / res.y, uv.y);
  float radius = 0.6 * pow(8.0, 1.0 - horizonCurve);
  return length(p - vec2(0.0, horizonHeight - radius)) - radius;
}

float field(vec2 uv, vec2 res, float t) {
  vec2 world = vec2(uv.x * res.x / res.y, uv.y);
  float e = hz_edge(uv, res);
  float above = max(e, 0.0);
  float below = max(-e, 0.0);
  vec2 warp = vec2(
    bd_fbm(world * 1.3 + vec2(t * 0.021, 0.0)),
    bd_fbm(world * 1.3 + vec2(5.2, 1.3) - vec2(0.0, t * 0.017))
  );
  float n = bd_fbm(world * vec2(1.1, 2.6) + 1.7 * warp + vec2(t * 0.013, 0.0));
  float curtains = bd_fbm(vec2(world.x * 5.0 + 2.0 * warp.x - t * 0.03, above * 6.0 - t * 0.01));
  float lit = 0.35 + 0.9 * n * curtains + 0.25 * n;
  float glow = 1.15 * exp(-above * horizonReach) * lit + 0.3 * exp(-above * 5.0) * curtains * curtains;
  float rim = exp(-below * 60.0) * (0.85 + 0.4 * n);
  float surface = below > 0.0 ? horizonSurface * smoothstep(0.35, 0.8, n) * exp(-below * 9.0) : 0.0;
  float tone = e > 0.0 ? glow * horizonGlow : max(rim, surface);
  vec2 speck = floor(bd_px(uv, res) / 2.0);
  float seed = hash21(vec2(hash21(speck), hash21(speck.yx + 31.7)) * 97.0);
  float star = step(1.0 - 0.0016 * horizonStars, seed) * smoothstep(0.1, 0.32, above);
  return max(bd_finish(tone, uv, res), star * step(0.3, bd_keep(uv, res)));
}
`;

const COLOR_FIELD = `
vec4 colorField(vec2 uv, vec2 res, float t) {
  float e = hz_edge(uv, res);
  float shade = e > 0.0 ? smoothstep(0.0, 0.3, e) : 0.25 + smoothstep(0.0, 0.08, -e) * 0.5;
  return paletteColor(shade);
}
`;

export const HORIZON: DitherPreset = {
  cell: 1,
  colorField: COLOR_FIELD,
  field: FIELD,
  id: "horizon",
  inks: {
    dark: ["transparent", "oklch(0.9 0.06 230)", "oklch(0.72 0.12 250)", "oklch(0.58 0.15 278)"],
    light: ["transparent", "oklch(0.55 0.15 255)", "oklch(0.6 0.14 262)", "oklch(0.62 0.13 282)"],
  },
  matrix: "bayer8",
  name: "Horizon",
  stillTime: 14,
  uniforms: {
    horizonCurve: 0.62,
    horizonGlow: 0.6,
    horizonHeight: 0.19,
    horizonReach: 13,
    horizonStars: 0.8,
    horizonSurface: 0.12,
  },
};
