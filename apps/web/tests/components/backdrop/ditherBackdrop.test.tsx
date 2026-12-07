import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { act } from "react";
import type { ReactNode } from "react";
import type { Root } from "react-dom/client";
import {
  DitherBackdrop,
  ripplesStillTime,
} from "../../../src/components/backdrop/DitherBackdrop.tsx";
import { HomeBackdrop } from "../../../src/components/backdrop/HomeBackdrop.tsx";
import { CAUSTIC_RIPPLES } from "../../../src/components/backdrop/ripples.ts";
import { createFakeGl, type FakeGl } from "../../support/fakeWebGl.ts";
import { type FrameDom, installFrameDom } from "../../support/frameDom.ts";

let client: typeof import("react-dom/client");
let root: Root | null = null;
let dom: FrameDom;
let fakeGl: FakeGl;
let originalGetContext: HTMLCanvasElement["getContext"];

const PREFERENCES_KEY = "scuttle.preferences.v1";

const mount = async (node: ReactNode) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(node));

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
  localStorage.clear();
});

afterAll(async () => {
  Reflect.set(HTMLCanvasElement.prototype, "getContext", originalGetContext);
  await GlobalRegistrator.unregister();
});

describe("DitherBackdrop", () => {
  test("draws the ripples once at the seeded still moment and requests no frames", async () => {
    for (const seed of [0, 21, 996]) {
      fakeGl = createFakeGl();
      const element = await mount(<DitherBackdrop seed={seed} />);
      dom.step(30, 100);

      expect(element?.dataset.state).toBe("static");
      expect(element?.dataset.backdrop).toBe(CAUSTIC_RIPPLES.id);
      expect(element?.getAttribute("aria-hidden")).toBe("true");
      expect(dom.pendingFrames()).toBe(0);
      expect(new Set(fakeGl.times)).toEqual(new Set([ripplesStillTime(seed)]));
      await act(async () => root?.unmount());
    }
  });

  test("compiles the restored ripples field into the shader", async () => {
    await mount(<DitherBackdrop seed={3} />);

    expect(fakeGl.sources.some((source) => source.includes("float d3 = length(q - c3);"))).toBe(
      true,
    );
  });
});

describe("HomeBackdrop", () => {
  test("shows the dither by default", async () => {
    const element = await mount(<HomeBackdrop />);

    expect(element?.dataset.backdropMode).toBe("dither");
  });

  test("shows glyph art when the backdrop style is glyph", async () => {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify({ backdropStyle: "glyph" }));
    const element = await mount(<HomeBackdrop />);

    expect(element?.dataset.backdropMode).toBe("glyph");
  });
});
