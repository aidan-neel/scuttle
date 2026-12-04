import { describe, expect, test } from "bun:test";
import { BACKDROP_SCENES } from "../../../src/components/backdrop/catalog.ts";
import { GLYPH_RAMP_STOPS, relativeLuminance } from "../../../src/lib/glyph/palette.ts";
import type { GlyphInk } from "../../../src/lib/glyph/palette.ts";

const HEX = /^#[0-9a-f]{6}$/;

const rgb = (hex: string) =>
  [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16) / 255) as [
    number,
    number,
    number,
  ];

const chroma = (hex: string) => {
  const channels = rgb(hex);

  return Math.max(...channels) - Math.min(...channels);
};

const hue = (hex: string) => {
  const [red, green, blue] = rgb(hex);
  const degrees =
    (Math.atan2(Math.sqrt(3) * (green - blue), 2 * red - green - blue) * 180) / Math.PI;

  return (degrees + 360) % 360;
};

const hueArc = (hues: readonly number[]) => {
  const sorted = [...hues].sort((left, right) => left - right);
  const gaps = sorted.map((value, index) => (sorted[index + 1] ?? (sorted[0] ?? 0) + 360) - value);

  return 360 - Math.max(...gaps);
};

const meanLuminance = (ink: GlyphInk) =>
  ink.ramp.reduce((sum, color) => sum + relativeLuminance([...rgb(color), 1]), 0) / ink.ramp.length;

const inks = BACKDROP_SCENES.flatMap((scene) => [
  { ink: scene.palette.dark, label: `${scene.id} dark` },
  { ink: scene.palette.light, label: `${scene.id} light` },
]);

describe("backdrop scene palettes", () => {
  test("give every scene its own colours instead of the page's theme tokens", () => {
    for (const { ink } of inks) {
      for (const color of [...ink.ramp, ink.accent]) {
        expect(color).toMatch(HEX);
      }
    }
  });

  test("give every variant a full ramp of distinct stops and a scrim stop inside it", () => {
    for (const { ink } of inks) {
      expect(ink.ramp).toHaveLength(GLYPH_RAMP_STOPS);
      expect(new Set(ink.ramp).size).toBe(GLYPH_RAMP_STOPS);
      expect(ink.calm).toBeGreaterThanOrEqual(0);
      expect(ink.calm).toBeLessThanOrEqual(GLYPH_RAMP_STOPS - 1);
      expect(ink.wash).toBeGreaterThan(0.5);
      expect(ink.wash).toBeLessThanOrEqual(1);
    }
  });

  test("keep each ramp chromatic and spread across several hues", () => {
    for (const { ink, label } of inks) {
      const vivid = ink.ramp.filter((color) => chroma(color) >= 0.12);

      expect({ label, vivid: vivid.length >= 6 }).toEqual({ label, vivid: true });
      expect({ label, accent: chroma(ink.accent) >= 0.4 }).toEqual({ label, accent: true });
      expect({ label, hues: hueArc(vivid.map(hue)) >= 45 }).toEqual({ label, hues: true });
    }
  });

  test("start each ramp in deep shadow and end it in a bright glow", () => {
    for (const { ink } of inks) {
      const [shadow, , , , , , , glow] = ink.ramp;

      expect(relativeLuminance([...rgb(shadow), 1])).toBeLessThan(0.05);
      expect(relativeLuminance([...rgb(glow), 1])).toBeGreaterThan(0.6);
    }
  });

  test("print light themes in a lighter ramp than dark themes", () => {
    for (const scene of BACKDROP_SCENES) {
      expect(meanLuminance(scene.palette.light)).toBeGreaterThan(meanLuminance(scene.palette.dark));
    }
  });
});
