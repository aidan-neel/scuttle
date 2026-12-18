import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
  getRenderMode,
  resetRenderModeCache,
  scheduleRenderModeDetection,
} from "../../src/lib/renderMode.ts";

const original = {
  document: Object.getOwnPropertyDescriptor(globalThis, "document"),
  window: Object.getOwnPropertyDescriptor(globalThis, "window"),
  requestAnimationFrame: Object.getOwnPropertyDescriptor(globalThis, "requestAnimationFrame"),
  cancelAnimationFrame: Object.getOwnPropertyDescriptor(globalThis, "cancelAnimationFrame"),
};

let frames: Map<number, FrameRequestCallback>;
let nextFrame: number;
let idle: Map<number, () => void>;
let nextIdle: number;
let canvasProbes: number;
let dataset: Record<string, string | undefined>;

const restore = (key: keyof typeof original) => {
  const descriptor = original[key];
  if (descriptor) Object.defineProperty(globalThis, key, descriptor);
  else Reflect.deleteProperty(globalThis, key);
};

beforeEach(() => {
  resetRenderModeCache();
  frames = new Map();
  nextFrame = 0;
  idle = new Map();
  nextIdle = 0;
  canvasProbes = 0;
  dataset = {};
  Reflect.set(globalThis, "document", {
    documentElement: { dataset },
    createElement: (tag: string) => {
      if (tag === "canvas") canvasProbes += 1;
      return { getContext: () => null };
    },
  });
  Reflect.set(globalThis, "window", {
    requestIdleCallback: (callback: () => void) => {
      nextIdle += 1;
      idle.set(nextIdle, callback);
      return nextIdle;
    },
    cancelIdleCallback: (id: number) => {
      idle.delete(id);
    },
  });
  Reflect.set(globalThis, "requestAnimationFrame", (callback: FrameRequestCallback) => {
    nextFrame += 1;
    frames.set(nextFrame, callback);
    return nextFrame;
  });
  Reflect.set(globalThis, "cancelAnimationFrame", (id: number) => {
    frames.delete(id);
  });
});

afterEach(() => {
  resetRenderModeCache();
  restore("document");
  restore("window");
  restore("requestAnimationFrame");
  restore("cancelAnimationFrame");
});

const flushFrame = () => {
  const callbacks = [...frames.values()];
  frames.clear();
  for (const callback of callbacks) callback(0);
};

const flushIdle = () => {
  const callbacks = [...idle.values()];
  idle.clear();
  for (const callback of callbacks) callback();
};

describe("scheduleRenderModeDetection", () => {
  test("probes WebGL only after the first frame and an idle slice", () => {
    scheduleRenderModeDetection();
    expect(getRenderMode()).toBeNull();
    expect(canvasProbes).toBe(0);
    expect(dataset.render).toBeUndefined();
    expect(frames.size).toBe(1);

    flushFrame();
    expect(idle.size).toBe(1);
    expect(canvasProbes).toBe(0);
    expect(dataset.render).toBeUndefined();

    flushIdle();
    expect(canvasProbes).toBe(1);
    expect(getRenderMode()).toBe("software");
    expect(dataset.render).toBe("software");
  });

  test("cancelling before the frame prevents detection", () => {
    const cancel = scheduleRenderModeDetection();
    cancel();
    flushFrame();
    flushIdle();
    expect(canvasProbes).toBe(0);
    expect(getRenderMode()).toBeNull();
  });
});
