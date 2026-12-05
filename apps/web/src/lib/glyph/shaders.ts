import type { GlyphMode } from "@/lib/glyph/mode";

const PRECISION = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
`;

export const VERTEX_SHADER = `
attribute vec2 a_position;
void main() {
  gl_Position = vec4(a_position, 0.0, 1.0);
}
`;

export const fieldShader = (field: string) => `${PRECISION}
uniform vec2 u_grid;
uniform float u_aspect;
uniform float u_time;
uniform float u_seed;
${field}
void main() {
  vec2 uv = gl_FragCoord.xy / u_grid;
  gl_FragColor = vec4(clamp(field(uv, u_aspect, u_time), 0.0, 1.0), 1.0);
}
`;

const COMPOSITE_COMMON = `${PRECISION}
uniform sampler2D u_cells;
uniform sampler2D u_pattern;
uniform sampler2D u_palette;
uniform vec2 u_grid;
uniform vec2 u_cellPx;
uniform float u_paletteSize;
uniform float u_wash;
uniform float u_lift;
uniform float u_calm;
uniform vec3 u_scrim;

vec4 glyph_entry(float index) {
  return texture2D(u_palette, vec2((index + 0.5) / u_paletteSize, 0.5));
}

vec4 glyph_ramp(float position) {
  float last = u_paletteSize - 2.0;
  float at = clamp(position, 0.0, last);
  float lower = min(floor(at), last);
  return mix(glyph_entry(lower), glyph_entry(min(lower + 1.0, last)), at - lower);
}

float glyph_veil() {
  vec2 offset = (gl_FragCoord.xy - u_grid * u_cellPx * 0.5) / max(u_scrim.xy, vec2(1.0));
  return 1.0 - u_scrim.z * exp(-dot(offset, offset) * 1.4);
}
`;

// Each cell picks a glyph by tone, with a stable per-cell jitter so tones
// between two glyphs dither instead of banding. Near-empty cells skip the
// jitter so blank sky stays blank. Every cell is filled with the ramp colour
// at its shade (the wash) and the glyph is inked `u_lift` stops along the
// ramp, so the scene reads in its own colours rather than the page's. Deep
// stops wash fully opaque so silhouettes stay crisp on light pages. The
// scrim settles the centre toward the calm stop and drops its glyphs.
const GLYPH_COMPOSITE = `${COMPOSITE_COMMON}
uniform float u_glyphs;

float glyph_jitter(vec2 p) {
  p = fract(p * vec2(0.1031, 0.1030));
  p += dot(p, p.yx + 33.33);
  return fract((p.x + p.y) * p.x);
}

void main() {
  vec2 scaled = gl_FragCoord.xy / u_cellPx;
  vec2 cell = floor(scaled);
  vec2 local = scaled - cell;
  vec3 value = texture2D(u_cells, (cell + 0.5) / u_grid).rgb;

  float top = u_glyphs - 1.0;
  float lifted = value.x * top;
  float index = clamp(floor(lifted + glyph_jitter(cell) * smoothstep(0.4, 1.4, lifted)), 0.0, top);
  float cover = texture2D(u_pattern, vec2((index + local.x) / u_glyphs, 1.0 - local.y)).a;

  float shade = value.y * (u_paletteSize - 2.0);
  vec4 accent = glyph_entry(u_paletteSize - 1.0);
  float veil = glyph_veil();
  vec4 paper = mix(mix(glyph_ramp(shade), accent, value.z * 0.55), glyph_ramp(u_calm), 1.0 - veil);
  vec4 ink = mix(glyph_ramp(shade + u_lift), accent, value.z);
  float mark = cover * veil;
  float paperAlpha = mix(1.0, u_wash, value.y) * paper.a * (1.0 - mark);
  float inkAlpha = ink.a * mark;
  gl_FragColor = vec4(paper.rgb * paperAlpha + ink.rgb * inkAlpha, paperAlpha + inkAlpha);
}
`;

// Ordered dithering over the same scene. Each cell lands between two ramp
// stops (its shade, lifted by the tone the way a glyph would ink it) and
// the threshold matrix picks one, so colour bands stay flat and their
// edges break into the matrix's pattern. Stops are never blended. The
// accent dithers in against a transposed threshold so its dots do not line
// up with the ramp's, and the scrim pulls the centre toward the calm stop.
const DITHER_COMPOSITE = `${COMPOSITE_COMMON}
uniform float u_matrixSize;

float dither_threshold(vec2 cell) {
  return texture2D(u_pattern, (mod(cell, u_matrixSize) + 0.5) / u_matrixSize).r;
}

void main() {
  vec2 cell = floor(gl_FragCoord.xy / u_cellPx);
  vec3 value = texture2D(u_cells, (cell + 0.5) / u_grid).rgb;

  float last = u_paletteSize - 2.0;
  float veil = glyph_veil();
  float position = mix(u_calm, value.y * last + value.x * u_lift * 0.6, veil);
  float lower = floor(position);
  float stop = clamp(lower + step(dither_threshold(cell), position - lower), 0.0, last);
  float accent = step(dither_threshold(cell.yx), value.z * veil * 0.75);

  vec4 color = mix(glyph_entry(stop), glyph_entry(u_paletteSize - 1.0), accent);
  float alpha = mix(1.0, u_wash, value.y) * color.a;
  gl_FragColor = vec4(color.rgb * alpha, alpha);
}
`;

export const compositeShader = (mode: GlyphMode): string =>
  mode.kind === "glyph" ? GLYPH_COMPOSITE : DITHER_COMPOSITE;
