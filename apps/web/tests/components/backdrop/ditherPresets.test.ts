import { describe, expect, test } from "bun:test";
import { DITHER_PRESETS } from "../../../src/components/backdrop/catalog.ts";
import { presetStillTime } from "../../../src/components/backdrop/DitherBackdrop.tsx";
import {
  BACKDROP_KIT,
  calmUniforms,
  HOME_CALM,
  INK_DENSITY,
} from "../../../src/components/backdrop/fields/kit.ts";
import { DITHER_MATRICES } from "../../../src/lib/dither/matrices.ts";

const FUNCTION_DEFINITION = /^\s*(?:float|vec2|vec3|vec4|void)\s+([A-Za-z_]\w*)\s*\(/gm;
const DECLARED_NAME = /\b(?:float|vec2|vec3|vec4|int|const\s+float)\s+([A-Za-z_]\w*)/g;
const CALM_UNIFORMS = Object.keys(calmUniforms(HOME_CALM, 3, 1));

const sourceOf = (preset: (typeof DITHER_PRESETS)[number]) =>
  `${preset.field}\n${preset.colorField ?? ""}`;

describe("dither backdrop presets", () => {
  test("offer several presets with unique ids and names", () => {
    const ids = DITHER_PRESETS.map((preset) => preset.id);

    expect(DITHER_PRESETS.length).toBeGreaterThanOrEqual(4);
    expect(new Set(ids).size).toBe(ids.length);
    for (const preset of DITHER_PRESETS) {
      expect(preset.name.trim()).not.toBe("");
      expect(DITHER_MATRICES).toContain(preset.matrix);
      expect(preset.cell).toBeGreaterThanOrEqual(2);
      expect(preset.cell).toBeLessThanOrEqual(3);
    }
  });

  test("define the dither-core entry points once and never reuse a helper name", () => {
    for (const preset of DITHER_PRESETS) {
      const names = [...sourceOf(preset).matchAll(FUNCTION_DEFINITION)].map((match) => match[1]);

      expect(preset.field).toContain("float field(vec2 uv, vec2 res, float t)");
      expect(names.filter((name) => name === "field")).toHaveLength(1);
      if (preset.colorField !== undefined) {
        expect(preset.colorField).toContain("vec4 colorField(vec2 uv, vec2 res, float t)");
      }
      expect(new Set(names).size).toBe(names.length);
    }
  });

  test("never declare names GLSL reserves or the engine owns", () => {
    for (const preset of DITHER_PRESETS) {
      const source = sourceOf(preset);
      const declared = [...source.matchAll(DECLARED_NAME)].map((match) => match[1] ?? "");
      const reserved = declared.filter((name) => /^(?:gl_|GL_|u_|dither_)/.test(name));

      expect(reserved).toEqual([]);
      expect(source).not.toContain("uniform ");
      expect(source).not.toContain("void main");
    }
  });

  test("use every uniform they pass and thin out under the top bar and the composer", () => {
    for (const preset of DITHER_PRESETS) {
      const source = sourceOf(preset);

      expect(preset.field).toContain(BACKDROP_KIT);
      expect(preset.field).toMatch(/bd_(?:finish|keep)\(/);
      for (const name of [...Object.keys(preset.uniforms), ...CALM_UNIFORMS]) {
        expect(source).toContain(name);
      }
    }
  });

  test("print on transparent paper in both appearances so the canvas shows through", () => {
    for (const preset of DITHER_PRESETS) {
      for (const palette of [preset.inks.dark, preset.inks.light]) {
        expect(palette[0]).toBe("transparent");
        expect(palette.length).toBeGreaterThanOrEqual(3);
        expect(new Set(palette).size).toBe(palette.length);
      }
      expect(preset.inks.light).toHaveLength(preset.inks.dark.length);
    }
  });

  test("print lighter themes at a lower density than dark ones", () => {
    expect(INK_DENSITY.light).toBeLessThan(INK_DENSITY.dark);
    expect(INK_DENSITY.light).toBeGreaterThan(0.5);
  });
});

describe("calmUniforms", () => {
  test("converts the calm area and top fade from CSS pixels to cells", () => {
    expect(calmUniforms(HOME_CALM, 2, 0.8)).toEqual({
      bdCalm: [HOME_CALM.width / 2, HOME_CALM.height / 2, HOME_CALM.lift / 2],
      bdDensity: 0.8,
      bdFade: [HOME_CALM.fadeFrom / 2, HOME_CALM.fadeTo / 2],
    });
  });

  test("starts the top fade below the tab bar's edge and clears the logo and composer", () => {
    expect(HOME_CALM.fadeFrom).toBeGreaterThan(0);
    expect(HOME_CALM.fadeTo).toBeGreaterThan(HOME_CALM.fadeFrom);
    expect(HOME_CALM.width).toBeGreaterThan(HOME_CALM.height);
  });
});

describe("presetStillTime", () => {
  test("picks one of a few fixed moments per seed so each visit composes differently", () => {
    for (const preset of DITHER_PRESETS) {
      const moments = new Set(
        Array.from({ length: 997 }, (_, seed) => presetStillTime(preset, seed)),
      );

      expect(moments.size).toBe(16);
      expect(presetStillTime(preset, 5)).toBe(presetStillTime(preset, 5));
      expect(Math.min(...moments)).toBe(preset.stillTime);
    }
  });
});
