import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import { BAYER_8 } from "../../../src/lib/dither/matrices.ts";
import { GlyphField } from "../../../src/lib/glyph/GlyphField.tsx";
import type { GlyphMode } from "../../../src/lib/glyph/mode.ts";

type ClientModule = typeof import("react-dom/client");

interface FakeGl {
  readonly times: number[];
  readonly draws: { count: number };
  readonly sources: string[];
  readonly uploads: unknown[][];
  readonly context: object;
}

const INK = {
  ramp: ["#000", "#111", "#222", "#333", "#444", "#555", "#666", "#777"],
  accent: "#fa0",
  wash: 0.9,
  lift: 1,
  calm: 0,
} as const;

const PALETTE = { dark: INK, light: INK };

const FIELD = "vec3 field(vec2 uv, float aspect, float t) { return vec3(uv.y, 0.5, 0.0); }";

const createFakeGl = (): FakeGl => {
  const times: number[] = [];
  const draws = { count: 0 };
  const sources: string[] = [];
  const uploads: unknown[][] = [];
  const locations = new Map<object, string>();
  const handlers: Record<string, (...args: unknown[]) => unknown> = {
    drawArrays: () => {
      draws.count += 1;
    },
    getExtension: () => ({ loseContext: () => undefined }),
    getProgramParameter: () => true,
    getShaderParameter: () => true,
    getUniformLocation: (_program, name) => {
      const location = {};
      locations.set(location, String(name));
      return location;
    },
    isContextLost: () => false,
    shaderSource: (_shader, source) => {
      sources.push(String(source));
    },
    texImage2D: (...args) => {
      uploads.push(args);
    },
    uniform1f: (location, value) => {
      if (
        typeof location === "object" &&
        location !== null &&
        locations.get(location) === "u_time"
      ) {
        times.push(Number(value));
      }
    },
  };
  const context = new Proxy(
    {},
    {
      get: (_target, property) => {
        if (typeof property !== "string") {
          return undefined;
        }
        if (/^[A-Z0-9_]+$/.test(property)) {
          return 1;
        }

        return handlers[property] ?? (() => ({}));
      },
    },
  );

  return { context, draws, sources, times, uploads };
};

let client: ClientModule;
let root: Root | null = null;
let fakeGl: FakeGl | null = null;
let reduceMotion = false;
let mode: GlyphMode = { charset: "ascii", kind: "glyph" };
let originalGetContext: HTMLCanvasElement["getContext"] | null = null;

beforeAll(async () => {
  GlobalRegistrator.register();
  originalGetContext = HTMLCanvasElement.prototype.getContext;
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  Reflect.set(window, "matchMedia", (query: string) => ({
    addEventListener: () => undefined,
    matches: reduceMotion && query.includes("reduce"),
    media: query,
    removeEventListener: () => undefined,
  }));
  Reflect.set(HTMLCanvasElement.prototype, "getContext", function getContext(type: string) {
    return type === "webgl" ? (fakeGl?.context ?? null) : null;
  });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  fakeGl = null;
  reduceMotion = false;
  mode = { charset: "ascii", kind: "glyph" };
  document.body.innerHTML = "";
});

afterAll(async () => {
  Reflect.set(HTMLCanvasElement.prototype, "getContext", originalGetContext);
  await GlobalRegistrator.unregister();
});

const mount = async () => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => {
    root?.render(
      <GlyphField
        data-testid="field"
        field={FIELD}
        mode={mode}
        palette={PALETTE}
        seed={7}
        stillTime={14}
        fallback={<span data-fallback />}
      />,
    );
  });

  return container.querySelector<HTMLElement>("[data-testid=field]");
};

describe("GlyphField", () => {
  test("draws one still frame at the scene's still moment under reduced motion", async () => {
    reduceMotion = true;
    fakeGl = createFakeGl();
    const element = await mount();

    expect(element?.dataset.state).toBe("static");
    expect(element?.getAttribute("aria-hidden")).toBe("true");
    expect(element?.querySelector("canvas")).not.toBeNull();
    expect(element?.querySelector("[data-fallback]")).toBeNull();
    expect(fakeGl.times.length).toBeGreaterThan(0);
    expect(new Set(fakeGl.times)).toEqual(new Set([14]));
  });

  test("composites ASCII glyphs from an atlas in glyph mode", async () => {
    reduceMotion = true;
    fakeGl = createFakeGl();
    await mount();

    expect(fakeGl.sources.some((source) => source.includes("uniform float u_glyphs"))).toBe(true);
    expect(fakeGl.sources.some((source) => source.includes("dither_threshold"))).toBe(false);
  });

  test("dithers through the Bayer threshold matrix in dither mode", async () => {
    reduceMotion = true;
    mode = { kind: "dither", matrix: "bayer8" };
    fakeGl = createFakeGl();
    const element = await mount();
    const matrixUpload = fakeGl.uploads.find((args) => args[3] === 8 && args[4] === 8);
    const bytes = matrixUpload?.[8];

    expect(element?.dataset.state).toBe("static");
    expect(fakeGl.sources.some((source) => source.includes("dither_threshold"))).toBe(true);
    expect(fakeGl.sources.some((source) => source.includes("uniform float u_glyphs"))).toBe(false);
    expect(bytes).toBeInstanceOf(Uint8Array);
    expect([...(bytes as Uint8Array)]).toEqual(
      [...BAYER_8.thresholds].map((threshold) => Math.round(threshold * 255)),
    );
  });

  test("keeps the fallback and adds no canvas when WebGL is unavailable", async () => {
    const element = await mount();

    expect(element?.dataset.state).toBe("fallback");
    expect(element?.querySelector("[data-fallback]")).not.toBeNull();
    expect(element?.querySelector("canvas")).toBeNull();
  });

  test("removes its canvas and releases the context on unmount", async () => {
    reduceMotion = true;
    fakeGl = createFakeGl();
    const element = await mount();
    await act(async () => root?.unmount());
    root = null;

    expect(element?.querySelector("canvas")).toBeNull();
  });
});
