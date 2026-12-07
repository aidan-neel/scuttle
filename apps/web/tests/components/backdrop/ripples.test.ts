import { describe, expect, test } from "bun:test";
import { ripplesStillTime } from "../../../src/components/backdrop/DitherBackdrop.tsx";
import { CAUSTIC_RIPPLES } from "../../../src/components/backdrop/ripples.ts";
import { DITHER_MATRICES } from "../../../src/lib/dither/matrices.ts";

const FUNCTION_DEFINITION = /^\s*(?:float|vec2|vec3|vec4|void)\s+([A-Za-z_]\w*)\s*\(/gm;
const DECLARED_NAME = /\b(?:float|vec2|vec3|vec4|int|const\s+float)\s+([A-Za-z_]\w*)/g;

describe("caustic ripples dither", () => {
  test("dithers through a 4x4 Bayer matrix at two CSS pixels per cell", () => {
    expect(DITHER_MATRICES).toContain(CAUSTIC_RIPPLES.matrix);
    expect(CAUSTIC_RIPPLES.matrix).toBe("bayer4");
    expect(CAUSTIC_RIPPLES.cell).toBe(2);
  });

  test("defines the field entry point once and never reuses a helper name", () => {
    const names = [...CAUSTIC_RIPPLES.field.matchAll(FUNCTION_DEFINITION)].map((match) => match[1]);

    expect(CAUSTIC_RIPPLES.field).toContain("float field(vec2 uv, vec2 res, float t)");
    expect(names.filter((name) => name === "field")).toHaveLength(1);
    expect(new Set(names).size).toBe(names.length);
  });

  test("never declares names GLSL reserves or the engine owns", () => {
    const declared = [...CAUSTIC_RIPPLES.field.matchAll(DECLARED_NAME)].map(
      (match) => match[1] ?? "",
    );

    expect(declared.filter((name) => /^(?:gl_|GL_|u_|dither_)/.test(name))).toEqual([]);
    expect(CAUSTIC_RIPPLES.field).not.toContain("uniform ");
    expect(CAUSTIC_RIPPLES.field).not.toContain("void main");
  });

  test("reads every uniform it is given", () => {
    for (const name of Object.keys(CAUSTIC_RIPPLES.uniforms)) {
      expect(CAUSTIC_RIPPLES.field).toContain(name);
    }
  });
});

describe("ripplesStillTime", () => {
  test("picks one of the curated moments per seed so each visit composes differently", () => {
    const moments = new Set(Array.from({ length: 997 }, (_, seed) => ripplesStillTime(seed)));

    expect([...moments].toSorted((a, b) => a - b)).toEqual([...CAUSTIC_RIPPLES.stillMoments]);
    expect(ripplesStillTime(5)).toBe(ripplesStillTime(5));
  });

  test("maps negative and fractional seeds onto a curated moment", () => {
    const moments: readonly number[] = CAUSTIC_RIPPLES.stillMoments;
    for (const seed of [-3, 2.7, -0.5]) {
      expect(moments).toContain(ripplesStillTime(seed));
    }
  });
});
