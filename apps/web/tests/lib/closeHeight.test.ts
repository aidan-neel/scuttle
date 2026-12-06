import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { MotionGlobalConfig, processFrame } from "motion/react";
import { closeHeight, MAX_PAINTED_STEP_PX } from "../../src/lib/useMeasuredHeight.ts";
import { leaveSpring } from "../../src/lib/motion.ts";

beforeAll(() => {
  GlobalRegistrator.register();
  MotionGlobalConfig.useManualTiming = true;
});

afterAll(async () => {
  MotionGlobalConfig.useManualTiming = false;
  await GlobalRegistrator.unregister();
});

/** Paints `close` frame by frame, `gapMs` apart, and returns each painted height. */
const paint = (box: HTMLElement, gapMs: number, frames: number) => {
  const start = performance.now();
  const heights: Array<number> = [];
  for (let index = 1; index <= frames; index += 1) {
    processFrame(start + index * gapMs);
    heights.push(Number.parseFloat(box.style.height));
  }

  return heights;
};

const steps = (heights: ReadonlyArray<number>, fromPx: number) =>
  heights.map((px, index) => (heights[index - 1] ?? fromPx) - px);

describe("closeHeight", () => {
  test("a tall card in a loaded browser never paints a step past the page's cap", async () => {
    const box = document.createElement("div");
    const fromPx = 640;
    const closing = closeHeight(box, fromPx, leaveSpring(fromPx));
    let shut = false;
    void closing.closed.then(() => {
      shut = true;
    });

    const heights = paint(box, 50, 120);
    await Promise.resolve();

    expect(Math.max(...steps(heights, fromPx))).toBeLessThanOrEqual(MAX_PAINTED_STEP_PX + 1e-9);
    expect(heights.at(-1)).toBe(0);
    expect(shut).toBe(true);
  });

  test("stop leaves the box where it was painted", () => {
    const box = document.createElement("div");
    const closing = closeHeight(box, 200, leaveSpring(200));
    paint(box, 16, 3);
    const stoppedAt = box.style.height;

    closing.stop();
    paint(box, 16, 10);

    expect(box.style.height).toBe(stoppedAt);
  });
});
