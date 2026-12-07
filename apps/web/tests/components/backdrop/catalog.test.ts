import { describe, expect, test } from "bun:test";
import {
  BACKDROP_SCENE_IDS,
  BACKDROP_SCENES,
  getBackdropScene,
} from "../../../src/components/backdrop/catalog.ts";
import { pickGlyphScene } from "../../../src/components/backdrop/HomeBackdrop.tsx";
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

describe("backdrop scene lookup", () => {
  test("lists every scene id once, in catalog order", () => {
    expect([...BACKDROP_SCENE_IDS]).toEqual(BACKDROP_SCENES.map((scene) => scene.id));
  });

  test("falls back to the first scene for an unknown or retired id", () => {
    expect(getBackdropScene("retired-scene")).toBe(BACKDROP_SCENES[0]);
    expect(getBackdropScene("mesh-glow.dither")).toBe(BACKDROP_SCENES[0]);
  });
});

describe("pickGlyphScene", () => {
  test("picks the same scene and seed for the same random source", () => {
    const random = () => 0.42;
    const first = pickGlyphScene(EMPTY_BAG, random);
    const second = pickGlyphScene(EMPTY_BAG, random);

    expect(second.scene.id).toBe(first.scene.id);
    expect(second.seed).toBe(first.seed);
    expect(first.bag.last).toBe(first.scene.id);
    expect(first.bag.queue).toHaveLength(BACKDROP_SCENES.length - 1);
  });

  test("shows every scene once before any repeats", () => {
    let state = 11;
    const random = () => {
      state = (state * 1_664_525 + 1_013_904_223) % 4_294_967_296;
      return state / 4_294_967_296;
    };
    let bag = EMPTY_BAG;
    const ids = Array.from({ length: BACKDROP_SCENES.length }, () => {
      const pick = pickGlyphScene(bag, random);
      bag = pick.bag;
      return pick.scene.id;
    });

    expect(new Set(ids).size).toBe(BACKDROP_SCENES.length);
  });

  test("drops retired dither ids left in a stored bag", () => {
    const pick = pickGlyphScene({ last: null, queue: ["mesh-glow.dither"] }, () => 0.3);

    expect(BACKDROP_SCENE_IDS).toContain(pick.bag.last ?? "");
    expect(pick.bag.queue.toSorted()).toEqual(
      BACKDROP_SCENE_IDS.filter((id) => id !== pick.bag.last).toSorted(),
    );
  });

  test("keeps the seed a whole number inside the shader's range", () => {
    for (const value of [0, 0.5, 0.999_999, 1, -1]) {
      const { seed } = pickGlyphScene(EMPTY_BAG, () => value);

      expect(Number.isInteger(seed)).toBe(true);
      expect(seed).toBeGreaterThanOrEqual(0);
      expect(seed).toBeLessThan(997);
    }
  });
});
