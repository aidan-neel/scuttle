import { HORIZON, SWELLS, swellGlsl } from "@/lib/dither/horizon";

export const VERTEX_SHADER = `#version 300 es
in vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

const NOISE = `
vec3 permute3(vec3 x) {
  return mod(((x * 34.0) + 1.0) * x, 289.0);
}

float snoise(vec2 v) {
  const vec4 C = vec4(0.211324865405187, 0.366025403784439, -0.577350269189626, 0.024390243902439);
  vec2 i = floor(v + dot(v, C.yy));
  vec2 x0 = v - i + dot(i, C.xx);
  vec2 i1 = (x0.x > x0.y) ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec4 x12 = x0.xyxy + C.xxzz;
  x12.xy -= i1;
  i = mod(i, 289.0);
  vec3 p = permute3(permute3(i.y + vec3(0.0, i1.y, 1.0)) + i.x + vec3(0.0, i1.x, 1.0));
  vec3 m = max(0.5 - vec3(dot(x0, x0), dot(x12.xy, x12.xy), dot(x12.zw, x12.zw)), 0.0);
  m = m * m;
  m = m * m;
  vec3 x = 2.0 * fract(p * C.www) - 1.0;
  vec3 h = abs(x) - 0.5;
  vec3 ox = floor(x + 0.5);
  vec3 a0 = x - ox;
  m *= 1.79284291400159 - 0.85373472095314 * (a0 * a0 + h * h);
  vec3 g;
  g.x = a0.x * x0.x + h.x * x0.y;
  g.yz = a0.yz * x12.xz + h.yz * x12.yw;
  return 130.0 * dot(m, g);
}

float fbm(vec2 p) {
  float sum = 0.0;
  float amp = 0.5;
  mat2 rotate = mat2(0.8, -0.6, 0.6, 0.8);
  for (int i = 0; i < 4; i++) {
    sum += amp * snoise(p);
    p = rotate * p * 2.02 + vec2(11.3, 4.7);
    amp *= 0.5;
  }
  return clamp(0.5 + 0.5 * sum / 0.9375, 0.0, 1.0);
}
`;

const [first, second, third] = SWELLS;

export const FRAGMENT_SHADER = `#version 300 es
precision highp float;

uniform vec2 u_resolution;
uniform float u_time;
uniform float u_revealInstant;
uniform sampler2D u_thresholds;
uniform float u_matrixSize;
uniform sampler2D u_palette;
uniform float u_paletteSize;

out vec4 outColor;
${NOISE}
float band(float y, float above, float below, float v) {
  return 1.0 - smoothstep(y - below, y + above, v);
}

float reveal(float t, float delay) {
  float duration = ${HORIZON.revealSeconds * HORIZON.speed};
  float raw = max(u_revealInstant, clamp(t / duration, 0.0, 1.0));
  float inv = 1.0 - raw;
  float eased = raw * 0.45 + (1.0 - inv * inv * inv) * 0.55;
  return smoothstep(delay, delay + 0.56, eased);
}

float field(vec2 uv, vec2 res, float t) {
  float aspect = res.x / max(res.y, 1.0);
  vec2 p = vec2((uv.x - 0.5) * aspect, uv.y);
  float flow = fbm(vec2(p.x * 1.1 + t * 0.24, uv.y * 1.8 - t * 0.12));
  float mist = snoise(vec2(p.x * 2.1 - t * 0.36, uv.y * 2.0 + t * 0.16)) * 0.032;

  float swell1 = ${swellGlsl(first)};
  float swell2 = ${swellGlsl(second)};
  float swell3 = ${swellGlsl(third)};

  float body1 = band(swell1, 0.14, 0.22, uv.y) * 0.42;
  float crest1 = exp(-abs(uv.y - swell1) * 18.0) * 0.54;
  float body2 = band(swell2, 0.16, 0.24, uv.y) * 0.32;
  float crest2 = exp(-abs(uv.y - swell2) * 16.0) * 0.48;
  float body3 = band(swell3, 0.18, 0.24, uv.y) * 0.22;
  float crest3 = exp(-abs(uv.y - swell3) * 14.0) * 0.38;

  float shimmer = 0.74 + 0.26 * sin(p.x * 4.4 - t * 1.5 + flow * 3.8);
  float spread = 0.58 + 0.42 * exp(-p.x * p.x * 0.4);
  float waves = (body1 + body2 + body3 + (crest1 + crest2 + crest3) * shimmer) * spread;
  float delay = clamp(uv.y * 0.44, 0.0, 0.44);
  return ${HORIZON.intensity} * waves * reveal(t, delay);
}

void main() {
  vec2 cell = floor(gl_FragCoord.xy);
  vec2 uv = (cell + 0.5) / u_resolution;
  float tone = clamp(field(uv, u_resolution, u_time), 0.0, 1.0);
  vec2 at = (mod(cell, u_matrixSize) + 0.5) / u_matrixSize;
  float threshold = (floor(texture(u_thresholds, at).r * 255.0 + 0.5) + 0.5) / 256.0;
  float scaled = tone * (u_paletteSize - 1.0);
  float index = floor(scaled);
  index = min(index + step(threshold, scaled - index), u_paletteSize - 1.0);
  outColor = texture(u_palette, vec2((index + 0.5) / u_paletteSize, 0.5));
}
`;
