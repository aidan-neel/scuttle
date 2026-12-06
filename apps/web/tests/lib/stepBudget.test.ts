import { describe, expect, test } from "bun:test";
import { createStepBudget, MAX_PAINTED_STEP_PX } from "../../src/lib/useMeasuredHeight.ts";

describe("createStepBudget", () => {
  test("paints the spring's height when the step is within the bound", () => {
    const step = createStepBudget();

    expect(step(0, 100, 120)).toBe(120);
    expect(step(16, 100, 80)).toBe(80);
  });

  test("moves at most the bound toward a height a long frame jumped past", () => {
    const step = createStepBudget();

    expect(step(0, 1, 58)).toBe(1 + MAX_PAINTED_STEP_PX);
    expect(step(16, 331, 0)).toBe(331 - MAX_PAINTED_STEP_PX);
  });

  test("reaches the target in bounded steps without overshooting", () => {
    const step = createStepBudget();
    const painted = [0];
    for (let frameMs = 0; painted.at(-1) !== 100; frameMs += 16) {
      painted.push(step(frameMs, painted.at(-1) ?? 0, 100));
    }

    expect(painted).toEqual([0, 32, 64, 96, 100]);
  });

  test("two boxes that grow in one frame share one step, so a row below moves one step", () => {
    const step = createStepBudget();
    const receipt = step(0, 0, 22.5);
    const reply = step(0, 74.6, 100.9);

    expect(receipt + (reply - 74.6)).toBe(MAX_PAINTED_STEP_PX);
    expect(step(16, reply, 100.9)).toBe(100.9);
  });

  test("a box that shrinks keeps its own step beside one that grows in the same frame", () => {
    const step = createStepBudget();

    expect(step(0, 0, 32)).toBe(32);
    expect(step(0, 200, 168)).toBe(168);
    expect(step(0, 50, 60)).toBe(50);
  });
});
