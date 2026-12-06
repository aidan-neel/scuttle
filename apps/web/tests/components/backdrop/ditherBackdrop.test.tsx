import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import { DITHER_PRESETS } from "../../../src/components/backdrop/catalog.ts";
import {
  DitherBackdrop,
  presetStillTime,
} from "../../../src/components/backdrop/DitherBackdrop.tsx";
import { createFakeGl, type FakeGl } from "../../support/fakeWebGl.ts";
import { type FrameDom, installFrameDom } from "../../support/frameDom.ts";

let client: typeof import("react-dom/client");
let root: Root | null = null;
let dom: FrameDom;
let fakeGl: FakeGl;
let originalGetContext: HTMLCanvasElement["getContext"];

const mount = async (preset: (typeof DITHER_PRESETS)[number], seed: number) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(<DitherBackdrop preset={preset} seed={seed} />));

  return container.querySelector<HTMLElement>("[data-backdrop]");
};

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
  originalGetContext = HTMLCanvasElement.prototype.getContext;
  Reflect.set(HTMLCanvasElement.prototype, "getContext", function getContext(type: string) {
    return type === "webgl" ? fakeGl.context : null;
  });
});

beforeEach(() => {
  fakeGl = createFakeGl();
  dom = installFrameDom();
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  dom.restore();
  document.body.innerHTML = "";
});

afterAll(async () => {
  Reflect.set(HTMLCanvasElement.prototype, "getContext", originalGetContext);
  await GlobalRegistrator.unregister();
});

describe("DitherBackdrop", () => {
  test("draws each preset once at its seeded still moment and requests no frames", async () => {
    for (const preset of DITHER_PRESETS) {
      fakeGl = createFakeGl();
      const element = await mount(preset, 21);
      dom.step(30, 100);

      expect(element?.dataset.state).toBe("static");
      expect(element?.dataset.backdropMode).toBe("dither");
      expect(element?.getAttribute("aria-hidden")).toBe("true");
      expect(dom.pendingFrames()).toBe(0);
      expect(new Set(fakeGl.times)).toEqual(new Set([presetStillTime(preset, 21)]));
      await act(async () => root?.unmount());
    }
  });

  test("compiles the preset's field and colour field into the shader", async () => {
    const preset = DITHER_PRESETS.find((entry) => entry.colorField !== undefined);
    await mount(preset ?? DITHER_PRESETS[0], 3);

    expect(fakeGl.sources.some((source) => source.includes("float bd_keep("))).toBe(true);
    expect(fakeGl.sources.some((source) => source.includes("vec4 colorField("))).toBe(
      preset !== undefined,
    );
  });
});
