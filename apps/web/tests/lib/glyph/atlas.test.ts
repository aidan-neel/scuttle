import { describe, expect, test } from "bun:test";
import {
  ASCII_RAMP,
  deviceCellSize,
  glyphCount,
  halftoneRadius,
} from "../../../src/lib/glyph/atlas.ts";

describe("glyph atlas", () => {
  test("orders the ASCII ramp from blank paper to a distinct glyph per tone", () => {
    expect(ASCII_RAMP[0]).toBe(" ");
    expect(new Set(ASCII_RAMP).size).toBe(ASCII_RAMP.length);
    expect(glyphCount("ascii")).toBe(ASCII_RAMP.length);
  });

  test("snaps cells to whole device pixels with a monospace aspect", () => {
    const cell = deviceCellSize(12, 1.5);

    expect(cell).toEqual({ height: 18, width: 11 });
    expect(deviceCellSize(1, 1)).toEqual({ height: 4, width: 3 });
  });

  test("grows halftone dots from nothing to half the cell", () => {
    const cell = { height: 20, width: 12 };
    const radii = Array.from({ length: glyphCount("halftone") }, (_, level) =>
      halftoneRadius(level, cell),
    );

    expect(radii[0]).toBe(0);
    expect(radii.at(-1)).toBe(6);
    for (let index = 1; index < radii.length; index += 1) {
      expect(radii[index] ?? 0).toBeGreaterThan(radii[index - 1] ?? 0);
    }
  });
});
