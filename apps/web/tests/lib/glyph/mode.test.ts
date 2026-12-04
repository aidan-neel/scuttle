import { describe, expect, test } from "bun:test";
import { BAYER_4, BAYER_8 } from "../../../src/lib/dither/matrices.ts";
import { deviceCellSize } from "../../../src/lib/glyph/atlas.ts";
import { modeCellSize, thresholdBytes } from "../../../src/lib/glyph/mode.ts";
import { compositeShader } from "../../../src/lib/glyph/shaders.ts";

describe("modeCellSize", () => {
  test("keeps the glyph cell's monospace aspect in glyph mode", () => {
    expect(modeCellSize({ charset: "ascii", kind: "glyph" }, 12, 2)).toEqual(deviceCellSize(12, 2));
  });

  test("uses square device-pixel cells in dither mode", () => {
    expect(modeCellSize({ kind: "dither", matrix: "bayer8" }, 4, 1.5)).toEqual({
      height: 6,
      width: 6,
    });
    expect(modeCellSize({ kind: "dither", matrix: "bayer4" }, 0.2, 1)).toEqual({
      height: 1,
      width: 1,
    });
  });
});

describe("thresholdBytes", () => {
  test("stores one distinct byte per Bayer rank, ordered like the matrix", () => {
    for (const map of [BAYER_4, BAYER_8]) {
      const bytes = thresholdBytes(map);

      expect(bytes).toHaveLength(map.size * map.size);
      expect(new Set(bytes).size).toBe(map.steps);
      for (const [index, byte] of bytes.entries()) {
        expect(byte / 255).toBeCloseTo(map.thresholds[index] ?? -1, 2);
      }
    }
  });
});

describe("compositeShader", () => {
  test("picks discrete ramp stops by threshold in dither mode and never blends them", () => {
    const source = compositeShader({ kind: "dither", matrix: "bayer8" });

    expect(source).toContain("step(dither_threshold(cell), position - lower)");
    expect(source).toContain("glyph_entry(stop)");
    expect(source).not.toContain("u_glyphs");
  });

  test("samples the glyph atlas in glyph mode", () => {
    const source = compositeShader({ charset: "halftone", kind: "glyph" });

    expect(source).toContain("uniform float u_glyphs");
    expect(source).not.toContain("dither_threshold");
  });
});
