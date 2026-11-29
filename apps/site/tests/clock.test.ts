import { describe, expect, test } from "bun:test";

import { createMotionClock, isStill, throttle } from "../src/lib/motion/clock.ts";
import type { FrameScheduler } from "../src/lib/motion/clock.ts";

const manualScheduler = () => {
  const queue = new Map<number, (now: number) => void>();
  let next = 1;
  const scheduler: FrameScheduler = {
    cancel: (handle) => {
      queue.delete(handle);
    },
    request: (callback) => {
      const handle = next;
      next += 1;
      queue.set(handle, callback);
      return handle;
    },
  };
  const frame = (now: number) => {
    const callbacks = [...queue.values()];
    queue.clear();
    for (const callback of callbacks) {
      callback(now);
    }
  };
  return { frame, pending: () => queue.size, scheduler };
};

describe("motion preferences", () => {
  test("motion is still when the visitor pauses it", () => {
    expect(isStill({ paused: true, reducedMotion: false })).toBe(true);
  });

  test("motion is still when the system asks for reduced motion", () => {
    expect(isStill({ paused: false, reducedMotion: true })).toBe(true);
  });

  test("motion runs when neither pause nor reduced motion is set", () => {
    expect(isStill({ paused: false, reducedMotion: false })).toBe(false);
  });
});

describe("createMotionClock", () => {
  test("advances time while running and freezes it while paused", () => {
    const { frame, scheduler } = manualScheduler();
    const clock = createMotionClock(scheduler);
    const seen: number[] = [];
    clock.subscribe((time) => seen.push(time));
    frame(1000);
    frame(1050);
    expect(clock.time()).toBeCloseTo(0.05);

    clock.setStill(true);
    frame(1100);
    frame(2000);
    expect(clock.time()).toBeCloseTo(0.05);

    clock.setStill(false);
    frame(3000);
    frame(3020);
    expect(clock.time()).toBeCloseTo(0.07);
    expect(seen.at(-1)).toBeCloseTo(0.07);
  });

  test("requests no frames while still, so paused loops cost nothing", () => {
    const { pending, scheduler } = manualScheduler();
    const clock = createMotionClock(scheduler, true);
    clock.subscribe(() => undefined);
    expect(pending()).toBe(0);
  });

  test("redraws subscribers once with a zero delta when motion stops", () => {
    const { frame, scheduler } = manualScheduler();
    const clock = createMotionClock(scheduler);
    const deltas: number[] = [];
    clock.subscribe((_, delta) => deltas.push(delta));
    frame(0);
    frame(16);
    clock.setStill(true);
    expect(deltas.at(-1)).toBe(0);
  });

  test("caps one long frame so a hidden tab never jumps the motion", () => {
    const { frame, scheduler } = manualScheduler();
    const clock = createMotionClock(scheduler);
    clock.subscribe(() => undefined);
    frame(0);
    frame(60_000);
    expect(clock.time()).toBeCloseTo(0.1);
  });
});

describe("throttle", () => {
  test("passes frames through at the requested rate", () => {
    const calls: number[] = [];
    const listener = throttle(10, (time) => calls.push(time));
    for (let index = 1; index <= 12; index += 1) {
      listener(index * 0.02, 0.02);
    }
    expect(calls).toEqual([0.1, 0.2]);
  });
});
