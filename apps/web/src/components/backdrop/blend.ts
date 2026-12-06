import type { GlyphMode } from "@/lib/glyph/mode";
import type { GlyphScrim } from "@/lib/glyph/palette";

export const BACKDROP_STRENGTH: Readonly<Record<GlyphMode["kind"], number>> = {
  dither: 0.18,
  glyph: 0.5,
};

export const COMPOSER_SCRIM: GlyphScrim = { height: 170, strength: 0.72, width: 540 };

export const BACKDROP_TOP_FEATHER = "linear-gradient(to bottom, rgb(0 0 0 / 0.3), #000 11rem)";

export const BACKDROP_EDGE_FEATHER =
  "radial-gradient(60% 65% at 50% 45%, #000 45%, rgb(0 0 0 / 0.45) 85%, rgb(0 0 0 / 0.2) 100%)";

export const ACCENT_STRENGTH = 0.6;
