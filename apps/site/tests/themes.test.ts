import { describe, expect, test } from "bun:test";

import { paletteIndex } from "../src/lib/dither/canvas2d.ts";
import { parseHex } from "../src/lib/dither/color.ts";
import { fieldTime, HORIZON, horizonTone, revealProgress } from "../src/lib/dither/horizon.ts";
import { applyTheme, getTheme, isThemeId, THEME_IDS, THEMES } from "../src/lib/themes.ts";

describe("themes", () => {
  test("ships the six Scuttle themes with Obsidian first", () => {
    expect(THEMES.map((theme) => theme.id)).toEqual([...THEME_IDS]);
    expect(THEMES[0]?.id).toBe("obsidian");
  });

  test("starts every horizon ramp on the theme's canvas colour", () => {
    for (const theme of THEMES) {
      expect(theme.horizon[0]).toBe(theme.swatch.canvas);
      expect(() => theme.horizon.map(parseHex)).not.toThrow();
    }
  });

  test("writes the theme and its appearance onto the root element", () => {
    const dataset: Record<string, string> = {};
    const root = { dataset, style: { colorScheme: "" } };
    applyTheme(root, "daylight");
    expect(root.dataset).toEqual({ appearance: "light", theme: "daylight" });
    expect(root.style.colorScheme).toBe("light");
  });

  test("rejects ids that are not themes", () => {
    expect(isThemeId("solarized")).toBe(false);
    expect(getTheme("paper").appearance).toBe("light");
  });
});

describe("horizon field", () => {
  test("shows the still frame when motion is reduced from the first paint", () => {
    expect(fieldTime(0, true)).toBe(HORIZON.stillTime);
  });

  test("holds the current moment when the visitor pauses mid-drift", () => {
    expect(fieldTime(10, true)).toBeCloseTo(10 * HORIZON.speed);
  });

  test("reveals fully at once under reduced motion", () => {
    expect(revealProgress(0, true, 0.44)).toBe(1);
    expect(revealProgress(0, false, 0.2)).toBe(0);
  });

  test("draws ink near the bottom and leaves the top as paper", () => {
    expect(horizonTone(0.5, 0.25, 3, 4.2, true)).toBeGreaterThan(0.15);
    expect(horizonTone(0.5, 0.98, 3, 4.2, true)).toBeLessThan(0.05);
  });

  test("dithers a tone between two palette steps by its threshold", () => {
    expect(paletteIndex(0.5, 0.2, 3)).toBe(1);
    expect(paletteIndex(0.6, 0.1, 3)).toBe(2);
    expect(paletteIndex(1.4, 0.9, 4)).toBe(3);
  });
});
