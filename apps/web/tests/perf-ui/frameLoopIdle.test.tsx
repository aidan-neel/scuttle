import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import { useFrameLoop } from "../../src/lib/dither/motion.ts";
import { type FrameDom, installFrameDom } from "../support/frameDom.ts";

let client: typeof import("react-dom/client");
let root: Root | null = null;
let dom: FrameDom;
let draws = 0;

function Probe({ fps, idleTimeoutMs }: { readonly fps: number; readonly idleTimeoutMs: number }) {
  const state = useFrameLoop(
    () => {
      draws += 1;
    },
    { fps, idleTimeoutMs },
  );

  return <div data-testid="probe" data-state={state} />;
}

const mount = async (fps = 20, idleTimeoutMs = 0) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(<Probe fps={fps} idleTimeoutMs={idleTimeoutMs} />));
};

const loopState = () => document.querySelector<HTMLElement>("[data-testid=probe]")?.dataset.state;

const sleep = (ms: number) =>
  act(async () => {
    await Bun.sleep(ms);
  });

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
});

beforeEach(() => {
  dom = installFrameDom();
  draws = 0;
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  dom.restore();
  document.body.innerHTML = "";
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

describe("useFrameLoop timer pacing", () => {
  test("waits between draws with a timer instead of chaining animation frames", async () => {
    await mount(20, 0);
    expect(dom.pendingFrames()).toBe(1);
    expect(draws).toBe(0);

    dom.step(1);
    expect(draws).toBe(1);
    expect(dom.pendingFrames()).toBe(0);

    await sleep(120);
    expect(draws).toBe(1);
    expect(dom.pendingFrames()).toBe(1);

    dom.step(1);
    expect(draws).toBe(2);
    expect(dom.pendingFrames()).toBe(0);
  });

  test("settles to a static frame after inactivity and resumes on activity", async () => {
    await mount(30, 60);
    dom.step(1);
    expect(loopState()).toBe("running");
    expect(draws).toBe(1);

    await sleep(140);
    expect(loopState()).toBe("static");
    expect(dom.pendingFrames()).toBe(0);
    expect(draws).toBe(1);

    await act(async () => {
      window.dispatchEvent(new Event("pointermove"));
    });
    expect(loopState()).toBe("running");
    expect(dom.pendingFrames()).toBe(1);

    dom.step(1);
    expect(draws).toBe(2);
    expect(dom.pendingFrames()).toBe(0);

    await sleep(140);
    expect(loopState()).toBe("static");
  });
});
