import type { Rgba } from "@/lib/dither/tokens";

export const GLYPH_RAMP_STOPS = 8;

export type GlyphRamp = readonly [string, string, string, string, string, string, string, string];

export interface GlyphInkLevels {
  readonly wash: number;
  readonly lift: number;
  readonly calm: number;
}

export interface GlyphInk extends GlyphInkLevels {
  readonly ramp: GlyphRamp;
  readonly accent: string;
}

export interface GlyphPalette {
  readonly dark: GlyphInk;
  readonly light: GlyphInk;
}

export interface GlyphScrim {
  readonly width: number;
  readonly height: number;
  readonly strength: number;
}

export const NO_SCRIM: GlyphScrim = { height: 0, strength: 0, width: 0 };

const linearChannel = (channel: number) =>
  channel <= 0.040_45 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;

export const relativeLuminance = ([red, green, blue]: Rgba): number =>
  0.2126 * linearChannel(red) + 0.7152 * linearChannel(green) + 0.0722 * linearChannel(blue);

export const isLightSurface = (surface: Rgba): boolean => relativeLuminance(surface) > 0.4;

export const pickGlyphInk = (palette: GlyphPalette, surface: Rgba): GlyphInk =>
  isLightSurface(surface) ? palette.light : palette.dark;
