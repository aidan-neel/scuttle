import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { act } from "react";
import type { Root } from "react-dom/client";
import { useDeferredReady } from "../../src/components/ui/useDeferredReady.ts";

let client: typeof import("react-dom/client");
let root: Root | null = null;
let frames: Map<number, FrameRequestCallback>;
let nextFrame: number;
let idle: Map<number, () => void>;
let nextIdle: number;
let framesRequested = 0;

const original = {
  requestAnimationFrame: Object.getOwnPropertyDescriptor(globalThis, "requestAnimationFrame"),
  cancelAnimationFrame: Object.getOwnPropertyDescriptor(globalThis, "cancelAnimationFrame"),
  requestIdleCallback: Object.getOwnPropertyDescriptor(globalThis, "requestIdleCallback"),
  cancelIdleCallback: Object.getOwnPropertyDescriptor(globalThis, "cancelIdleCallback"),
};

const restore = (key: keyof typeof original) => {
  const descriptor = original[key];
  if (descriptor) Object.defineProperty(globalThis, key, descriptor);
  else Reflect.deleteProperty(globalThis, key);
};

function Probe({ enabled }: { readonly enabled: boolean }) {
  const ready = useDeferredReady(enabled);
  return <div data-testid="probe" data-ready={String(ready)} />;
}

const ready = () => document.querySelector<HTMLElement>("[data-testid=probe]")?.dataset.ready;

beforeAll(async () => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "IS_REACT_ACT_ENVIRONMENT", true);
  client = await import("react-dom/client");
});

beforeEach(() => {
  frames = new Map();
  nextFrame = 0;
  idle = new Map();
  nextIdle = 0;
  framesRequested = 0;
  Reflect.set(globalThis, "requestAnimationFrame", (callback: FrameRequestCallback) => {
    nextFrame += 1;
    framesRequested += 1;
    frames.set(nextFrame, callback);
    return nextFrame;
  });
  Reflect.set(globalThis, "cancelAnimationFrame", (id: number) => {
    frames.delete(id);
  });
  Reflect.set(globalThis, "requestIdleCallback", (callback: () => void) => {
    nextIdle += 1;
    idle.set(nextIdle, callback);
    return nextIdle;
  });
  Reflect.set(globalThis, "cancelIdleCallback", (id: number) => {
    idle.delete(id);
  });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  root = null;
  document.body.innerHTML = "";
  for (const key of Object.keys(original) as Array<keyof typeof original>) restore(key);
});

afterAll(async () => {
  Reflect.deleteProperty(globalThis, "IS_REACT_ACT_ENVIRONMENT");
  await GlobalRegistrator.unregister();
});

const mount = async (enabled = true) => {
  const container = document.createElement("div");
  document.body.append(container);
  root = client.createRoot(container);
  await act(async () => root?.render(<Probe enabled={enabled} />));
};

describe("useDeferredReady", () => {
  test("stays false through the first frame and flips after idle", async () => {
    await mount();
    expect(ready()).toBe("false");
    expect(frames.size).toBe(1);

    for (const callback of frames.values()) callback(0);
    frames.clear();
    expect(idle.size).toBe(1);
    expect(ready()).toBe("false");

    await act(async () => {
      for (const callback of idle.values()) callback();
    });
    idle.clear();
    expect(ready()).toBe("true");

    await act(async () => root?.render(<Probe enabled />));
    expect(ready()).toBe("true");
    expect(framesRequested).toBe(1);
  });

  test("schedules nothing while disabled", async () => {
    await mount(false);
    expect(ready()).toBe("false");
    expect(framesRequested).toBe(0);
    expect(idle.size).toBe(0);
  });
});
