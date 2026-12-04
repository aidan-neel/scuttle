import type { GlyphCharset } from "@/lib/glyph/atlas";
import { GLYPH_RAMP_STOPS } from "@/lib/glyph/palette";
import type { GlyphPalette } from "@/lib/glyph/palette";

export interface BackdropScene {
  readonly id: string;
  readonly name: string;
  readonly charset: GlyphCharset;
  readonly speed: number;
  readonly stillTime: number;
  readonly field: string;
  readonly palette: GlyphPalette;
}

// Shared GLSL for every scene. A field returns vec3(tone, shade, accent):
// tone picks the glyph, shade walks the scene's eight-stop colour ramp
// (`sk_stop(0.0)` is the deepest shadow, `sk_stop(7.0)` the brightest
// glow), and accent mixes in the scene's focal colour.
export const SCENE_KIT = `
float sk_hash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}

float sk_noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = sk_hash(i);
  float b = sk_hash(i + vec2(1.0, 0.0));
  float c = sk_hash(i + vec2(0.0, 1.0));
  float d = sk_hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

float sk_fbm(vec2 p) {
  float sum = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 4; i++) {
    sum += amp * sk_noise(p);
    p = mat2(0.8, -0.6, 0.6, 0.8) * p * 2.03 + vec2(7.1, 3.7);
    amp *= 0.5;
  }
  return sum / 0.9375;
}

float sk_stop(float index) {
  return clamp(index / ${GLYPH_RAMP_STOPS - 1}.0, 0.0, 1.0);
}

float sk_stars(vec2 p, float t, float density) {
  vec2 grid = p * 38.0;
  vec2 id = floor(grid);
  float pick = sk_hash(id + u_seed);
  if (pick > density) {
    return 0.0;
  }
  vec2 offset = vec2(sk_hash(id + 3.1), sk_hash(id + 7.7)) * 0.6 + 0.2;
  float d = length(grid - id - offset);
  float twinkle = 0.65 + 0.35 * sin(t * (0.8 + pick * 9.0) + pick * 60.0);
  return smoothstep(0.5, 0.0, d) * twinkle * (0.45 + 0.55 * sk_hash(id + 1.3));
}

vec3 sk_over(vec3 under, vec3 top, float cover) {
  return mix(under, top, clamp(cover, 0.0, 1.0));
}
`;
