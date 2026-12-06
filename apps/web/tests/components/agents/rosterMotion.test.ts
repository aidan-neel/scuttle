/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { heightReveal, reducedHeightReveal } from "../../../src/lib/motion.ts";

describe("reducedHeightReveal", () => {
  test("never animates height, so a box's height lands in the commit that mounts or removes it", () => {
    const states = [
      reducedHeightReveal.initial,
      reducedHeightReveal.animate,
      reducedHeightReveal.exit,
    ];

    expect(states.every((state) => !("height" in state))).toBe(true);
  });

  test("fades in and out like the full reveal", () => {
    expect(reducedHeightReveal.initial.opacity).toBe(heightReveal.initial.opacity);
    expect(reducedHeightReveal.animate.opacity).toBe(heightReveal.animate.opacity);
    expect(reducedHeightReveal.exit.opacity).toBe(heightReveal.exit.opacity);
    expect(reducedHeightReveal.transition.duration).toBeGreaterThan(0);
  });
});
