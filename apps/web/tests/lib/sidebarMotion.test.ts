import { describe, expect, test } from "bun:test";
import {
  expandButtonOpacity,
  expandSlotFraction,
  RIGHT_SIDEBAR_SLIDE_PX,
  rightSidebarContentOpacity,
  rightSidebarContentWidth,
  rightSidebarContentX,
  rightSidebarFrameWidth,
  sidebarContentOpacity,
  sidebarFrameWidth,
} from "../../src/lib/sidebarMotion.ts";

const samples = Array.from({ length: 1001 }, (_, i) => i / 1000);

describe("sidebar collapse choreography", () => {
  test("the control being revealed starts to appear on the first frame of motion", () => {
    expect(expandButtonOpacity(0.02)).toBeGreaterThan(0);
    expect(sidebarContentOpacity(0.98)).toBeGreaterThan(0);
  });

  test("sidebar content or the expand button is visible at every progress", () => {
    for (const p of samples) {
      expect(Math.max(sidebarContentOpacity(p), expandButtonOpacity(p))).toBeGreaterThan(0);
    }
  });

  test("expand button only shows while its slot is open", () => {
    for (const p of samples) {
      if (expandButtonOpacity(p) === 0) continue;
      expect(expandSlotFraction(p)).toBeGreaterThan(0);
    }
  });

  test("open and collapsed endpoints rest at full or zero values", () => {
    expect([sidebarContentOpacity(0), expandButtonOpacity(0), expandSlotFraction(0)]).toEqual([
      1, 0, 0,
    ]);
    expect([sidebarContentOpacity(1), expandButtonOpacity(1), expandSlotFraction(1)]).toEqual([
      0, 1, 1,
    ]);
  });

  test("values stay monotonic so interrupted toggles never jump backwards", () => {
    for (let i = 1; i < samples.length; i++) {
      const [a, b] = [samples[i - 1] ?? 0, samples[i] ?? 0];
      expect(sidebarContentOpacity(b)).toBeLessThanOrEqual(sidebarContentOpacity(a));
      expect(expandButtonOpacity(b)).toBeGreaterThanOrEqual(expandButtonOpacity(a));
      expect(expandSlotFraction(b)).toBeGreaterThanOrEqual(expandSlotFraction(a));
    }
  });

  test("rail frame width interpolates smoothly between open width and collapsed gutter", () => {
    expect(sidebarFrameWidth(280, 0)).toBe("calc(280px + 0rem)");
    expect(sidebarFrameWidth(280, 1)).toBe("calc(0px + 0.5rem)");
    expect(sidebarFrameWidth(280, 1 - 1e-7)).toBe("calc(0px + 0.5rem)");
    expect(sidebarFrameWidth(280, 0.5)).toBe("calc(140px + 0.25rem)");
  });
});

describe("right sidebar motion", () => {
  test("closed and open endpoints rest at zero and full values", () => {
    expect([rightSidebarContentOpacity(0), rightSidebarContentX(0)]).toEqual([
      0,
      RIGHT_SIDEBAR_SLIDE_PX,
    ]);
    expect([rightSidebarContentOpacity(1), rightSidebarContentX(1)]).toEqual([1, 0]);
  });

  test("content opacity and slide offset stay monotonic across progress", () => {
    for (let i = 1; i < samples.length; i++) {
      const [a, b] = [samples[i - 1] ?? 0, samples[i] ?? 0];
      expect(rightSidebarContentOpacity(b)).toBeGreaterThanOrEqual(rightSidebarContentOpacity(a));
      expect(rightSidebarContentX(b)).toBeLessThanOrEqual(rightSidebarContentX(a));
    }
  });

  test("frame width scales the clamped right sidebar width and snaps tiny sub-pixel edges", () => {
    const target = rightSidebarContentWidth(560);
    expect(target).toBe("min(560px, max(0px, 100cqi - 22.5rem))");
    expect(rightSidebarFrameWidth(560, 0)).toBe(`calc(${target} * 0)`);
    expect(rightSidebarFrameWidth(560, 1e-7)).toBe(`calc(${target} * 0)`);
    expect(rightSidebarFrameWidth(560, 0.5)).toBe(`calc(${target} * 0.5)`);
    expect(rightSidebarFrameWidth(560, 1)).toBe(`calc(${target} * 1)`);
  });
});
