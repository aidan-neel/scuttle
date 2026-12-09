import { describe, expect, test } from "bun:test";
import {
  expandButtonOpacity,
  expandSlotOpen,
  RIGHT_SIDEBAR_SLIDE_PX,
  rightSidebarContentOpacity,
  rightSidebarContentWidth,
  rightSidebarContentX,
  rightSidebarFrameWidth,
  sidebarCanvasShift,
  sidebarContentOpacity,
  sidebarRailWidth,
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

  test("expand button only shows while its slot is open, in either direction", () => {
    for (const p of samples) {
      if (expandButtonOpacity(p) === 0) continue;
      expect(expandSlotOpen(true, p)).toBe(true);
      expect(expandSlotOpen(false, p)).toBe(true);
    }
  });

  test("the expand slot opens in one step on collapse and closes only once the rail lands open", () => {
    expect(expandSlotOpen(true, 0)).toBe(true);
    expect(expandSlotOpen(false, 0.01)).toBe(true);
    expect(expandSlotOpen(false, 1e-7)).toBe(false);
    expect(expandSlotOpen(false, 0)).toBe(false);
  });

  test("open and collapsed endpoints rest at full or zero values", () => {
    expect([sidebarContentOpacity(0), expandButtonOpacity(0)]).toEqual([1, 0]);
    expect([sidebarContentOpacity(1), expandButtonOpacity(1)]).toEqual([0, 1]);
  });

  test("values stay monotonic so interrupted toggles never jump backwards", () => {
    for (let i = 1; i < samples.length; i++) {
      const [a, b] = [samples[i - 1] ?? 0, samples[i] ?? 0];
      expect(sidebarContentOpacity(b)).toBeLessThanOrEqual(sidebarContentOpacity(a));
      expect(expandButtonOpacity(b)).toBeGreaterThanOrEqual(expandButtonOpacity(a));
    }
  });

  test("the rail lays out at its final width in one step instead of per frame", () => {
    expect(sidebarRailWidth(280, false)).toBe("280px");
    expect(sidebarRailWidth(280, true)).toBe("0.5rem");
  });

  test("the canvas rests untransformed once the rail lands either way", () => {
    expect(sidebarCanvasShift(280, 0, false)).toBe("none");
    expect(sidebarCanvasShift(280, 1, true)).toBe("none");
    expect(sidebarCanvasShift(280, 1 - 1e-7, true)).toBe("none");
  });

  test("the canvas starts where the old rail edge was, so a toggle never jumps it", () => {
    expect(sidebarCanvasShift(280, 0, true)).toBe("translateX(calc((280px - 0.5rem) * 1))");
    expect(sidebarCanvasShift(280, 1, false)).toBe("translateX(calc((280px - 0.5rem) * -1))");
  });

  test("an interrupted toggle keeps the canvas edge where the rail edge was drawn", () => {
    expect(sidebarCanvasShift(280, 0.5, true)).toBe("translateX(calc((280px - 0.5rem) * 0.5))");
    expect(sidebarCanvasShift(280, 0.5, false)).toBe("translateX(calc((280px - 0.5rem) * -0.5))");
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
