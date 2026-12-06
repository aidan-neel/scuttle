import type { DitherMatrix } from "@/lib/dither/matrices";
import type { DitherUniforms } from "@/lib/dither/shader";
import type { DitherPalette } from "@/lib/dither/tokens";

export interface DitherInks {
  readonly dark: DitherPalette;
  readonly light: DitherPalette;
}

export const INK_DENSITY = { dark: 1, light: 0.8 } as const satisfies Record<
  keyof DitherInks,
  number
>;

export interface DitherPreset {
  readonly id: string;
  readonly name: string;
  readonly field: string;
  readonly colorField?: string;
  readonly matrix: DitherMatrix;
  readonly cell: number;
  readonly uniforms: DitherUniforms;
  readonly inks: DitherInks;
  readonly stillTime: number;
}

export interface BackdropCalm {
  readonly fadeFrom: number;
  readonly fadeTo: number;
  readonly width: number;
  readonly height: number;
  readonly lift: number;
}

export const HOME_CALM: BackdropCalm = {
  fadeFrom: 24,
  fadeTo: 220,
  height: 240,
  lift: 20,
  width: 620,
};

export const calmUniforms = (
  calm: BackdropCalm,
  cell: number,
  density: number,
): DitherUniforms => ({
  bdCalm: [calm.width / cell, calm.height / cell, calm.lift / cell],
  bdCell: cell,
  bdDensity: density,
  bdFade: [calm.fadeFrom / cell, calm.fadeTo / cell],
});

export const inkMix = (color: string, share: number, base = "var(--color-canvas)"): string =>
  `color-mix(in oklch, ${color} ${share}%, ${base})`;

// Fades thin the dot density instead of the alpha so every dot stays crisp,
// and the floor drops faint tones that would only draw a sparse lattice.
export const BACKDROP_KIT = `
vec2 bd_px(vec2 uv, vec2 res) {
  return uv * res * bdCell;
}

float bd_keep(vec2 uv, vec2 res) {
  vec2 cells = vec2((uv.x - 0.5) * res.x, (1.0 - uv.y) * res.y);
  float top = smoothstep(bdFade.x, bdFade.y, cells.y);
  vec2 q = vec2(cells.x, cells.y - res.y * 0.5 + bdCalm.z) / bdCalm.xy;
  return top * smoothstep(0.55, 1.3, length(q));
}

float bd_finish(float tone, vec2 uv, vec2 res) {
  float kept = tone * bd_keep(uv, res) * bdDensity;
  return max(kept - 0.035, 0.0) / 0.965;
}

float bd_noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash21(i), hash21(i + vec2(1.0, 0.0)), u.x),
    mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), u.x),
    u.y
  );
}

float bd_fbm(vec2 p) {
  float sum = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 3; i++) {
    sum += amp * bd_noise(p);
    p = p * 2.03 + vec2(17.1, 9.2);
    amp *= 0.5;
  }
  return sum / 0.875;
}
`;
