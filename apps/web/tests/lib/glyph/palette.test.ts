import { describe, expect, test } from "bun:test";
import { isLightSurface, pickGlyphInk, relativeLuminance } from "../../../src/lib/glyph/palette.ts";
import type { GlyphInk } from "../../../src/lib/glyph/palette.ts";

const ink = (accent: string): GlyphInk => ({
  accent,
  calm: 0,
  lift: 1,
  ramp: ["#000", "#111", "#222", "#333", "#444", "#555", "#666", "#777"],
  wash: 0.9,
});

const PALETTE = { dark: ink("#f80"), light: ink("#08f") };

describe("relativeLuminance", () => {
  test("spans zero for black to one for white", () => {
    expect(relativeLuminance([0, 0, 0, 1])).toBe(0);
    expect(relativeLuminance([1, 1, 1, 1])).toBeCloseTo(1, 5);
  });
});

describe("pickGlyphInk", () => {
  test("uses the dark ink on the dark theme canvases", () => {
    for (const canvas of [0x18_18_18, 0x2e_34_40, 0x18_15_12]) {
      const surface = [
        ((canvas >> 16) & 0xff) / 255,
        ((canvas >> 8) & 0xff) / 255,
        (canvas & 0xff) / 255,
        1,
      ] as const;

      expect(isLightSurface(surface)).toBe(false);
      expect(pickGlyphInk(PALETTE, surface)).toBe(PALETTE.dark);
    }
  });

  test("uses the light ink on white and warm paper canvases", () => {
    expect(pickGlyphInk(PALETTE, [1, 1, 1, 1])).toBe(PALETTE.light);
    expect(pickGlyphInk(PALETTE, [0xf8 / 255, 0xf5 / 255, 0xef / 255, 1])).toBe(PALETTE.light);
  });
});
