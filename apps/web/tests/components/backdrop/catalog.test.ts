import { describe, expect, test } from "bun:test";
import {
  BACKDROP_SCENE_IDS,
  BACKDROP_SCENES,
  getBackdropScene,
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
    expect([...BACKDROP_SCENE_IDS]).toEqual(ids);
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

  test("falls back to the first scene for an unknown id", () => {
    expect(getBackdropScene("retired-scene")).toBe(BACKDROP_SCENES[0]);
  });
});

describe("pickBackdrop", () => {
  test("picks the same scene and seed for the same random source", () => {
    const random = () => 0.42;
    const first = pickBackdrop(EMPTY_BAG, random);
    const second = pickBackdrop(EMPTY_BAG, random);

    expect(second.scene.id).toBe(first.scene.id);
    expect(second.seed).toBe(first.seed);
    expect(first.bag.last).toBe(first.scene.id);
    expect(first.bag.queue).toHaveLength(BACKDROP_SCENES.length - 1);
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
