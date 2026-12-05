import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { act, type ReactNode } from "react";
import type { Root } from "react-dom/client";
import { HORIZON_ACCENT } from "../../../src/components/backdrop/accents.ts";
import { DitherAccent } from "../../../src/components/backdrop/DitherAccent.tsx";
import { ReviewDeskPanel } from "../../../src/components/shell/DeskSwitch.tsx";
import { resetRenderModeCache } from "../../../src/lib/renderMode.ts";
import { createFakeGl, type FakeGl } from "../../support/fakeWebGl.ts";
import { type FrameDom, installFrameDom } from "../../support/frameDom.ts";

let client: typeof import("react-dom/client");
let root: Root | null = null;
let dom: FrameDom;
let fakeGl: FakeGl;
let originalGetContext: HTMLCanvasElement["getContext"];

const mount = async (node: ReactNode) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(node));

  return container.querySelector<HTMLElement>("[data-dither-accent]");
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
  resetRenderModeCache();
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
  resetRenderModeCache();
  await GlobalRegistrator.unregister();
});

describe("dither accent motion", () => {
  test("animates a default accent in a focused window", async () => {
    const accent = await mount(<DitherAccent accent={HORIZON_ACCENT} />);

    expect(accent?.dataset.state).toBe("running");
    expect(dom.pendingFrames()).toBe(1);
  });

  test("draws the still moment and requests no frames when mounted in an unfocused window", async () => {
    dom.state.focused = false;
    const accent = await mount(<DitherAccent accent={HORIZON_ACCENT} />);
    dom.step(30);

    expect(accent?.dataset.state).toBe("paused");
    expect(accent?.querySelector("canvas")).not.toBeNull();
    expect(dom.pendingFrames()).toBe(0);
    expect(new Set(fakeGl.times)).toEqual(new Set([HORIZON_ACCENT.stillTime]));
  });

  test("holds its last frame on blur and stops requesting frames", async () => {
    const accent = await mount(<DitherAccent accent={HORIZON_ACCENT} />);
    await act(async () => dom.step(10, 100));
    await act(async () => dom.blur());
    const drawsAfterBlur = fakeGl.draws.count;
    dom.step(30, 100);

    expect(accent?.dataset.state).toBe("paused");
    expect(dom.pendingFrames()).toBe(0);
    expect(fakeGl.draws.count).toBe(drawsAfterBlur);
  });

  test("renders the Review desk placeholder as a still frame with no frame loop", async () => {
    const accent = await mount(<ReviewDeskPanel />);
    dom.step(30);

    expect(accent?.dataset.state).toBe("static");
    expect(dom.pendingFrames()).toBe(0);
    expect(new Set(fakeGl.times)).toEqual(new Set([HORIZON_ACCENT.stillTime]));
  });
});
