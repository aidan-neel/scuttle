import { describe, expect, test } from "bun:test";

import { eyesFacing, gazeTowards } from "../src/lib/gaze";

const EYE = { width: 11, height: 23 };

describe("gazeTowards", () => {
  test("looks straight ahead when the pointer is on the face", () => {
    expect(gazeTowards({ x: 0, y: 0 })).toEqual({ x: 0, y: 0 });
  });

  test("never turns a face side-on, however far the pointer is", () => {
    const gaze = gazeTowards({ x: -100_000, y: 100_000 });

    expect(gaze.x).toBeLessThan(0);
    expect(gaze.y).toBeGreaterThan(0);
    expect(Math.hypot(gaze.x, gaze.y)).toBeLessThanOrEqual(0.4201);
  });

  test("stops at the limit of a face that is partly covered", () => {
    const gaze = gazeTowards({ x: 100_000, y: 0 }, { left: -0.4, right: -0.1 });

    expect(gaze.x).toBe(-0.1);
  });
});

describe("eyesFacing", () => {
  test("draws a matching pair when facing ahead", () => {
    const [left, right] = eyesFacing({ x: 0, y: 0 }, EYE);

    expect(left?.width).toBeCloseTo(right?.width ?? 0);
    expect(left?.y).toBeCloseTo(right?.y ?? 0);
  });

  test("narrows the eye that turns away", () => {
    const [left, right] = eyesFacing({ x: -0.4, y: 0 }, EYE);

    expect(left?.width).toBeLessThan(right?.width ?? 0);
  });

  test("closes to a slit without vanishing", () => {
    const [left] = eyesFacing({ x: 0, y: 0 }, EYE, 0);

    expect(left?.height).toBe(1);
  });
});
