import { BACKDROP_KIT } from "@/components/backdrop/fields/kit";
import type { DitherPreset } from "@/components/backdrop/fields/kit";

const FIELD = `${BACKDROP_KIT}
vec2 mg_anchor(float fi) {
  if (fi < 0.5) {
    return vec2(1.02, 0.98);
  }
  if (fi < 1.5) {
    return vec2(-0.04, 0.12);
  }
  if (fi < 2.5) {
    return vec2(0.86, -0.06);
  }
  return vec2(0.1, 1.04);
}

vec2 mg_center(float fi, float t) {
  vec2 sway = vec2(sin(t * 0.31 + fi * 1.7), cos(t * 0.23 + fi * 2.9));
  return mg_anchor(fi) + 0.08 * sway;
}

float mg_weight(vec2 uv, vec2 res, float fi, float t) {
  float aspect = res.x / res.y;
  vec2 warp = (vec2(fbm(uv * 1.4 + fi), fbm(uv * 1.4 + vec2(7.3, fi))) - 0.5) * 0.22;
  vec2 d = (uv + warp - mg_center(fi, t)) * vec2(aspect, 1.0);
  float size = glowSize * (fi > 2.5 ? 0.7 : 1.0);
  return exp(-dot(d, d) / (size * size));
}

float field(vec2 uv, vec2 res, float t) {
  float sum = 0.0;
  for (int i = 0; i < 4; i++) {
    sum += mg_weight(uv, res, float(i), t);
  }
  return bd_finish((1.0 - exp(-sum * 1.2)) * glowIntensity, uv, res);
}
`;

const COLOR_FIELD = `
vec4 colorField(vec2 uv, vec2 res, float t) {
  vec4 color = vec4(0.0);
  float total = 0.0;
  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float w = mg_weight(uv, res, fi, t) + 1e-4;
    color += w * paletteColor(fi / 3.0);
    total += w;
  }
  return color / total;
}
`;

export const MESH_GLOW: DitherPreset = {
  cell: 3,
  colorField: COLOR_FIELD,
  field: FIELD,
  id: "mesh-glow",
  inks: {
    dark: [
      "transparent",
      "oklch(0.62 0.14 295)",
      "oklch(0.64 0.1 230)",
      "oklch(0.72 0.11 55)",
      "oklch(0.64 0.13 345)",
    ],
    light: [
      "transparent",
      "oklch(0.6 0.16 295)",
      "oklch(0.62 0.12 235)",
      "oklch(0.72 0.14 58)",
      "oklch(0.64 0.16 350)",
    ],
  },
  matrix: "bayer8",
  name: "Mesh Glow",
  stillTime: 40,
  uniforms: {
    glowIntensity: 0.52,
    glowSize: 0.48,
  },
};
