import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import { useFrameLoop } from "../../../src/lib/dither/motion.ts";
import { type FrameDom, installFrameDom } from "../../support/frameDom.ts";

let client: typeof import("react-dom/client");
let root: Root | null = null;
let dom: FrameDom;
let draws: Array<readonly [number, number]> = [];

function Probe({ enabled }: { readonly enabled: boolean }) {
  const state = useFrameLoop((time, delta) => draws.push([time, delta]), {
    enabled,
    stillTime: 5,
  });

  return <div data-testid="probe" data-state={state} />;
}

const mount = async (enabled = true) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(<Probe enabled={enabled} />));
};

const loopState = () => document.querySelector<HTMLElement>("[data-testid=probe]")?.dataset.state;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
});

beforeEach(() => {
  dom = installFrameDom();
  draws = [];
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  dom.restore();
  document.body.innerHTML = "";
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

describe("useFrameLoop window focus", () => {
  test("pauses on window blur and resumes drawing on focus", async () => {
    await mount();
    dom.step(4);
    expect(loopState()).toBe("running");
    expect(draws.length).toBeGreaterThan(0);

    await act(async () => dom.blur());
    const drawnBeforeBlur = draws.length;
    dom.step(30);

    expect(loopState()).toBe("paused");
    expect(dom.pendingFrames()).toBe(0);
    expect(draws).toHaveLength(drawnBeforeBlur);

    await act(async () => dom.focus());
    dom.step(4);

    expect(loopState()).toBe("running");
    expect(draws.length).toBeGreaterThan(drawnBeforeBlur);
  });

  test("starts paused with no frame requests when the document lacks focus", async () => {
    dom.state.focused = false;
    await mount();
    dom.step(30);

    expect(loopState()).toBe("paused");
    expect(dom.pendingFrames()).toBe(0);
    expect(draws).toHaveLength(0);
  });

  test("stays paused on focus while the tab is hidden, then runs once it is visible", async () => {
    dom.state.focused = false;
    dom.state.visibility = "hidden";
    await mount();
    await act(async () => dom.focus());

    expect(loopState()).toBe("paused");
    expect(dom.pendingFrames()).toBe(0);

    dom.state.visibility = "visible";
    await act(async () => dom.changeVisibility());

    expect(loopState()).toBe("running");
    expect(dom.pendingFrames()).toBe(1);
  });

  test("keeps a disabled loop on its single still frame through blur and focus", async () => {
    await mount(false);
    await act(async () => dom.blur());
    await act(async () => dom.focus());
    dom.step(30);

    expect(loopState()).toBe("static");
    expect(draws).toEqual([[5, 0]]);
  });
});
