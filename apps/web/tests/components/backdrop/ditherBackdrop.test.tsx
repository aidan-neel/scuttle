import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { act } from "react";
import type { ReactNode } from "react";
import type { Root } from "react-dom/client";
import { DitherBackdrop } from "../../../src/components/backdrop/DitherBackdrop.tsx";
import { DitherPattern, RANDOM_PATTERNS } from "../../../src/components/backdrop/patterns.ts";
import { HomeBackdrop } from "../../../src/components/backdrop/HomeBackdrop.tsx";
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
  sessionStorage.clear();
});

afterAll(async () => {
  Reflect.set(HTMLCanvasElement.prototype, "getContext", originalGetContext);
  await GlobalRegistrator.unregister();
});

describe("DitherBackdrop", () => {
  test("keeps the moving fade aligned to the pane", async () => {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify({ ditherPattern: "fade" }));
    const element = await mount(<DitherBackdrop />);
    for (let frame = 0; frame < 4; frame += 1) {
      dom.step(1, 100);
      await Bun.sleep(100);
    }

    expect(element?.dataset.state).toBe("running");
    expect(element?.dataset.backdrop).toBe("fade");
    expect(element?.getAttribute("aria-hidden")).toBe("true");
    expect(element?.classList.contains("inset-0")).toBe(true);
    expect(element?.classList.contains("w-screen")).toBe(false);
    expect(dom.pendingFrames()).toBeGreaterThan(0);
    expect(new Set(fakeGl.times).size).toBeGreaterThan(2);
  });

  test("respects reduced motion", async () => {
    dom.state.reducedMotion = true;
    const element = await mount(<DitherBackdrop />);
    dom.step(30, 100);
    expect(element?.dataset.state).toBe("static");
    expect(dom.pendingFrames()).toBe(0);
    expect(new Set(fakeGl.times)).toEqual(new Set([0]));
  });
});

describe("HomeBackdrop", () => {
  test("shows the dither by default", async () => {
    const element = await mount(<HomeBackdrop />);

    expect(element?.dataset.backdropMode).toBe("dither");
  });

  test("shuffles the illustrated patterns once per visit and skips previews", async () => {
    const ids = [];
    for (let i = 0; i <= RANDOM_PATTERNS.length; i++) {
      const element = await mount(<HomeBackdrop />);
      const id = element?.dataset.backdrop;
      ids.push(id);
      await act(async () => root?.render(<HomeBackdrop />));
      expect(element?.dataset.backdrop).toBe(id);
      await act(async () => root?.unmount());
      if (i === 0) {
        await mount(<DitherBackdrop preview />);
        await act(async () => root?.unmount());
      }
    }
    expect(new Set(ids.slice(0, -1))).toEqual(new Set(RANDOM_PATTERNS));
    expect(ids.at(-1)).not.toBe(ids.at(-2));
  });

  for (const value of DitherPattern.literals) {
    test(`loads the stored ${value} pattern with motion`, async () => {
      localStorage.setItem(PREFERENCES_KEY, JSON.stringify({ ditherPattern: value }));
      const element = await mount(<HomeBackdrop />);
      expect(element?.dataset.backdrop).toBe(value);
      expect(element?.dataset.state).toBe("running");
      expect(dom.pendingFrames()).toBeGreaterThan(0);
    });
  }

  test("shows glyph art when the backdrop style is glyph", async () => {
    localStorage.setItem(PREFERENCES_KEY, JSON.stringify({ backdropStyle: "glyph" }));
    const element = await mount(<HomeBackdrop />);

    expect(element?.dataset.backdropMode).toBe("glyph");
  });
});
