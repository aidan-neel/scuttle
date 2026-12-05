import { describe, expect, test } from "bun:test";
import { boundedStepPx, MAX_PAINTED_STEP_PX } from "../../src/lib/useMeasuredHeight.ts";

describe("boundedStepPx", () => {
  test("paints the spring's height when the step is within the bound", () => {
    expect(boundedStepPx(100, 120)).toBe(120);
    expect(boundedStepPx(100, 80)).toBe(80);
  });

  test("moves at most the bound toward a height a long frame jumped past", () => {
    expect(boundedStepPx(1, 58)).toBe(1 + MAX_PAINTED_STEP_PX);
    expect(boundedStepPx(331, 0)).toBe(331 - MAX_PAINTED_STEP_PX);
  });

  test("reaches the target in bounded steps without overshooting", () => {
    const painted = [0];
    while (painted.at(-1) !== 100) painted.push(boundedStepPx(painted.at(-1) ?? 0, 100));

    expect(painted).toEqual([0, 32, 64, 96, 100]);
  });
});
