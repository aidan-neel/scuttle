import { describe, expect, test } from "bun:test";
import {
  BACKDROP_SCENES,
  BACKDROP_VARIANT_IDS,
  BACKDROP_VARIANTS,
  backdropSceneOf,
  getBackdropVariant,
} from "../../../src/components/backdrop/catalog.ts";
import { pickBackdrop } from "../../../src/components/backdrop/GlyphBackdrop.tsx";
import { EMPTY_BAG } from "../../../src/components/backdrop/shuffle.ts";
import { GLYPH_CHARSETS } from "../../../src/lib/glyph/atlas.ts";

const FUNCTION_DEFINITION = /^\s*(?:float|vec2|vec3|vec4|void)\s+([A-Za-z_]\w*)\s*\(/gm;
const DECLARED_NAME = /\b(?:float|vec2|vec3|vec4|int|const\s+float)\s+([A-Za-z_]\w*)/g;

describe("backdrop catalog", () => {
  test("offers several scenes with unique ids", () => {
    const ids = BACKDROP_SCENES.map((scene) => scene.id);

    expect(BACKDROP_SCENES.length).toBeGreaterThanOrEqual(5);
    expect(new Set(ids).size).toBe(ids.length);
  });

  test("gives every scene a supported charset and a positive speed and still moment", () => {
    for (const scene of BACKDROP_SCENES) {
      expect(GLYPH_CHARSETS).toContain(scene.charset);
      expect(scene.speed).toBeGreaterThan(0);
      expect(scene.stillTime).toBeGreaterThan(0);
      expect(scene.name.trim()).not.toBe("");
    }
  });

  test("defines the field entry point exactly once per scene", () => {
    for (const scene of BACKDROP_SCENES) {
      const names = [...scene.field.matchAll(FUNCTION_DEFINITION)].map((match) => match[1]);

      expect(names.filter((name) => name === "field")).toHaveLength(1);
      expect(scene.field).toContain("vec3 field(vec2 uv, float aspect, float t)");
      expect(new Set(names).size).toBe(names.length);
    }
  });

  test("never declares names GLSL reserves or the engine owns", () => {
    for (const scene of BACKDROP_SCENES) {
      const declared = [...scene.field.matchAll(DECLARED_NAME)].map((match) => match[1] ?? "");
      const reserved = declared.filter(
        (name) => name.startsWith("gl_") || name.startsWith("GL_") || name.startsWith("u_"),
      );

      expect(reserved).toEqual([]);
      expect(scene.field).not.toContain("uniform ");
      expect(scene.field).not.toContain("void main");
    }
  });
});

describe("backdrop variants", () => {
  test("offers every scene once as ASCII glyphs and once as an ordered dither", () => {
    const ascii = BACKDROP_VARIANTS.filter((variant) => variant.mode.kind === "glyph");
    const dither = BACKDROP_VARIANTS.filter((variant) => variant.mode.kind === "dither");

    expect(ascii.map((variant) => variant.scene)).toEqual([...BACKDROP_SCENES]);
    expect(dither.map((variant) => variant.scene)).toEqual([...BACKDROP_SCENES]);
    expect(new Set(BACKDROP_VARIANT_IDS).size).toBe(BACKDROP_SCENES.length * 2);
    expect([...BACKDROP_VARIANT_IDS]).toEqual(BACKDROP_VARIANTS.map((variant) => variant.id));
  });

  test("keeps the scene id for ASCII variants so stored bags stay valid", () => {
    for (const scene of BACKDROP_SCENES) {
      expect(getBackdropVariant(scene.id).mode).toEqual({ charset: scene.charset, kind: "glyph" });
    }
  });

  test("dithers with a Bayer matrix on small square cells", () => {
    for (const variant of BACKDROP_VARIANTS) {
      if (variant.mode.kind !== "dither") {
        continue;
      }
      expect(variant.mode.matrix).toStartWith("bayer");
      expect(variant.cellHeight).toBeLessThan(8);
    }
  });

  test("maps every variant back to its scene", () => {
    for (const variant of BACKDROP_VARIANTS) {
      expect(backdropSceneOf(variant.id)).toBe(variant.scene.id);
    }
  });

  test("falls back to the first variant for an unknown id", () => {
    expect(getBackdropVariant("retired-scene")).toBe(BACKDROP_VARIANTS[0]);
  });
});

describe("pickBackdrop", () => {
  test("picks the same scene and seed for the same random source", () => {
    const random = () => 0.42;
    const first = pickBackdrop(EMPTY_BAG, random);
    const second = pickBackdrop(EMPTY_BAG, random);

    expect(second.variant.id).toBe(first.variant.id);
    expect(second.seed).toBe(first.seed);
    expect(first.bag.last).toBe(first.variant.id);
    expect(first.bag.queue).toHaveLength(BACKDROP_VARIANTS.length - 1);
  });

  test("draws both ASCII and dithered variants and never the same scene twice in a row", () => {
    let state = 11;
    const random = () => {
      state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
      return state / 4_294_967_296;
    };
    let bag = EMPTY_BAG;
    const picks = Array.from({ length: BACKDROP_VARIANTS.length * 4 }, () => {
      const pick = pickBackdrop(bag, random);
      bag = pick.bag;
      return pick.variant;
    });

    expect(new Set(picks.map((variant) => variant.mode.kind))).toEqual(
      new Set(["glyph", "dither"]),
    );
    expect(new Set(picks.map((variant) => variant.id)).size).toBe(BACKDROP_VARIANTS.length);
    for (let index = 1; index < picks.length; index += 1) {
      expect(picks[index]?.scene.id).not.toBe(picks[index - 1]?.scene.id);
    }
  });

  test("keeps the seed a whole number inside the shader's range", () => {
    for (const value of [0, 0.5, 0.999_999, 1, -1]) {
      const { seed } = pickBackdrop(EMPTY_BAG, () => value);

      expect(Number.isInteger(seed)).toBe(true);
      expect(seed).toBeGreaterThanOrEqual(0);
      expect(seed).toBeLessThan(997);
    }
  });
});
