import { BACKDROP_KIT, inkMix } from "@/components/backdrop/fields/kit";
import type { DitherPreset } from "@/components/backdrop/fields/kit";

const FIELD = `${BACKDROP_KIT}
float ct_height(vec2 p, float t) {
  vec2 q = p + vec2(4.3 + t * 0.008, 2.9 + t * 0.003);
  q += 0.3 * vec2(snoise(q * 0.45 + vec2(1.7, t * 0.008)), snoise(q * 0.45 + vec2(8.3, -t * 0.006)));
  return 0.5 + 0.34 * snoise(q * 0.85) + 0.14 * snoise(q * 1.9 + 4.1);
}

float ct_line(float h, float hx, float hy, float width) {
  float v = h * contoursLines;
  float offset = abs(fract(v + 0.5) - 0.5);
  float perCell = max(length(vec2(hx - h, hy - h)) * contoursLines, 1e-4);
  float d = offset / perCell;
  float line = 1.0 - smoothstep(width * 0.5 - 0.5, width * 0.5 + 0.5, d);
  return line * (1.0 - smoothstep(0.08, 0.14, offset));
}

float field(vec2 uv, vec2 res, float t) {
  float unit = contoursScale / 400.0;
  vec2 p = bd_px(uv - 0.5, res) * unit;
  vec2 e = vec2(unit * bdCell, 0.0);
  float h = ct_height(p, t);
  float hx = ct_height(p + e.xy, t);
  float hy = ct_height(p + e.yx, t);
  float tone = ct_line(h, hx, hy, 1.2) * 0.5;
  float nearest = floor(h * contoursLines + 0.5);
  float isIndex = 1.0 - step(0.5, mod(nearest, contoursIndex));
  tone = mix(tone, ct_line(h, hx, hy, 1.6), isIndex);
  vec2 grad = vec2(hx - h, hy - h) / unit;
  vec3 n = normalize(vec3(-grad * 0.9, 1.0));
  float lit = dot(n, normalize(vec3(-0.6, 0.6, 0.6)));
  float shade = contoursRelief * 0.28 * smoothstep(0.6, 0.15, lit);
  float keep = bd_keep(uv, res);
  return max(tone * smoothstep(0.1, 0.5, keep) * bdDensity, bd_finish(shade, uv, res));
}
`;

export const CONTOURS: DitherPreset = {
  cell: 1,
  field: FIELD,
  id: "contours",
  inks: {
    dark: ["transparent", inkMix("var(--color-fg)", 22), inkMix("var(--color-fg)", 40)],
    light: ["transparent", inkMix("var(--color-fg)", 18), inkMix("var(--color-fg)", 34)],
  },
  matrix: "bayer4",
  name: "Contours",
  stillTime: 6,
  uniforms: {
    contoursIndex: 5,
    contoursLines: 16,
    contoursRelief: 0.45,
    contoursScale: 0.75,
  },
};
