import type { DitherMatrix, ThresholdMap } from "@/lib/dither/matrices";
import { deviceCellSize } from "@/lib/glyph/atlas";
import type { CellSize, GlyphCharset } from "@/lib/glyph/atlas";

export type GlyphMode =
  | { readonly kind: "glyph"; readonly charset: GlyphCharset }
  | { readonly kind: "dither"; readonly matrix: DitherMatrix };

export const modeCellSize = (mode: GlyphMode, cssHeight: number, dpr: number): CellSize => {
  if (mode.kind === "glyph") {
    return deviceCellSize(cssHeight, dpr);
  }
  const side = Math.max(1, Math.round(cssHeight * dpr));

  return { height: side, width: side };
};

export const thresholdBytes = (map: ThresholdMap): Uint8Array =>
  Uint8Array.from(map.thresholds, (threshold) => Math.round(threshold * 255));
