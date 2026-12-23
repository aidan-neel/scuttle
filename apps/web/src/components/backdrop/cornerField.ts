import type { DitherPattern } from "./patterns";

const shapes = {
  fade: `
  float phase = t * 0.52359878 + step(0.5, uv.y) * 1.7;
  float x = edge.x;
  float crest = 0.53 + 0.17 * sin(9.0 * x - phase)
                     + 0.09 * cos(16.0 * x + phase * 2.0)
                     + 0.05 * sin(31.0 * x - phase);
  float depth = edge.y / (0.36 - 0.19 * smoothstep(0.0, 0.93, x));
  float wash = 1.0 - smoothstep(-0.14, crest + 0.42, depth);
  float foam = 1.0 - smoothstep(0.0, 0.18, abs(depth - crest + 0.13));
  return (0.82 * wash + 0.21 * foam) * (1.0 - smoothstep(0.12, 1.06, x));`,
  tide: `
  float row = floor(p.y / 8.0);
  float x = mod(p.x + row * 11.0 - t * 3.0, 23.0);
  float wave = floor(0.5 + 1.6 * sin(x * 0.524 + t * 1.4));
  if (x > 12.0 || mod(p.y, 8.0) != 4.0 + wave) return 0.0;
  return fade;`,
  contours: `
  float height = length(q) - 3.2 * t + 10.0 * sin(q.x / 21.0 + q.y / 16.0 + t * 0.4) + 6.0 * cos(q.y / 11.0);
  float line = abs(fract(height / 17.0) - 0.5);
  return fade * (0.04 + 0.9 * (1.0 - smoothstep(0.01, 0.12, line)));`,
  "flow-field": `
  float y = q.y + 13.0 * sin(q.x / 32.0 + q.y / 42.0 - t * 0.55) + q.x * 0.13;
  float streak = 0.65 + 0.35 * sin(q.x / 14.0 - t * 1.7 + floor(y / 10.0) * 7.0);
  return fade * streak * pow(max(0.0, cos(y * 0.62)), 3.0);`,
  ridgelines: `
  float x = (q.x - 45.0 - 8.0 * cos(q.y / 13.0 + t * 0.8)) / 24.0;
  float ridge = 22.0 * exp(-x*x) + 4.0 * sin(q.x / 13.0 + q.y / 36.0 - t);
  return fade * pow(max(0.0, cos((q.y - ridge) * 0.63)), 2.0);`,
  beams: `
  float angle = atan(q.y + 15.0, q.x + 12.0);
  float rays = cos(27.0 * angle + 1.2 * cos(12.0 * angle + t * 0.65) + 1.3 * sin(t * 0.48));
  return fade * (0.05 + 0.77 * pow(max(0.0, rays), 3.0));`,
  nautilus: `
  vec2 offset = q - vec2(38.0, 32.0);
  float r = max(1.0, length(offset));
  float angle = atan(offset.y, offset.x + 0.001) - t * 0.16;
  float spiral = fract(log(r) * 0.96 - angle / 6.283185);
  float shell = smoothstep(0.78, 1.0, spiral);
  float ribs = pow(max(0.0, cos(24.0 * angle + 4.0 * spiral)), 5.0);
  return fade * (0.06 + 0.85 * shell + 0.56 * ribs * spiral);`,
  sonar: `
  float r = length(q);
  float angle = atan(q.y, q.x + 0.001);
  float ring = 1.0 - smoothstep(0.2, 1.2, abs(mod(r + 14.0, 28.0) - 14.0));
  float tick = step(0.94, cos(angle * 72.0)) * step(0.82, fract(r / 28.0));
  float bearing = 0.78 + 0.76 * sin(t * 0.72);
  float sweep = exp(-11.0 * abs(angle - bearing)) * step(angle, bearing);
  float ping = min(length(q - vec2(49., 18.)), length(q - vec2(22., 43.)));
  return fade * (0.72 * ring + tick + 0.65 * sweep + 1.0 - smoothstep(1.5, 4.0, ping));`,
  kelp: `
  float plants = 0.0;
  for (int i = 0; i < 6; i++) {
    float k = float(i);
    float height = 85.0 - k * 8.0 + 10.0 * sin(k * 3.8);
    float x = q.x - (10.0 + 23.0 * k + 6.0 * sin(q.y * 0.085 + k - t * 0.85));
    float side = mod(floor(q.y / 9.0), 2.0) * 2.0 - 1.0;
    vec2 leaf = vec2((x * side - 5.0) / 6.0, (mod(q.y, 9.0) - 4.5) / 3.0);
    leaf.y -= leaf.x * 1.15;
    float blade = 1.0 - smoothstep(0.45, 1.1, length(leaf));
    float stem = 1.0 - smoothstep(0.2, 1.2, abs(x));
    plants = max(plants, max(stem, blade) * (1.0 - smoothstep(height - 10.0, height, q.y)));
  }
  return fade * plants;`,
  "sunlit-water": `
  vec2 water = q * vec2(0.046, 0.085) + vec2(t * 0.4, t * 0.17);
  water += vec2(snoise(water * 0.48), snoise(water * 0.42 + 9.0)) * 0.48;
  float a = sin(water.x + sin(water.y)) + cos(water.y + sin(water.x));
  float b = cos(water.x * 1.7 - water.y * 0.8) + sin(water.y * 1.4);
  float light = min(abs(a), abs(b));
  return fade * (0.035 + 0.82 * exp(-7.0 * light));`,
} satisfies Record<DitherPattern, string>;

const cornerMask = (preview: boolean) => `
  vec2 p = floor(edge * res);
  vec2 radius = min(res * ${preview ? "vec2(0.86, 0.48)" : "vec2(0.61, 0.42)"}, vec2(440.0, 210.0));
  float fade = 1.0 - smoothstep(0.0, 1.0, length(p / radius));
  if (fade <= 0.0) return 0.0;
  vec2 q = p / radius * vec2(180.0, 100.0);
`;

export const cornerField = (pattern: DitherPattern, preview: boolean, blendFade = false) => `
float patternTone(vec2 edge, vec2 uv, vec2 res, float t) {
  ${pattern === "fade" ? "" : cornerMask(preview)}
  ${shapes[pattern]}
}
${blendFade ? `float edgeTone(vec2 edge, vec2 uv, float t) { ${shapes.fade} }` : ""}
float field(vec2 uv, vec2 res, float t) {
  vec2 edge = uv.y < 0.5 ? uv : 1.0 - uv;
  float feather = 1.0 - smoothstep(0.0, 1.0, length(edge / vec2(0.58, 0.44)));
  if (feather <= 0.0) return 0.0;
  float tone = patternTone(edge, uv, res, t);
  ${blendFade ? "tone = mix(tone, 1.0, 0.38 * edgeTone(edge, uv, t));" : ""}
  float grain = hash21(floor(uv * res)) - 0.5;
  return max(0.0, feather * (0.34 * tone + 0.16 * feather + 0.7 * grain));
}
`;
