import { describe, expect, test } from "bun:test";
import { getRootFontSizePx, remToPx } from "@/lib/uiScale.ts";

describe("uiScale", () => {
  test("falls back to the 100% root font size outside the browser", () => {
    expect(getRootFontSizePx()).toBe(16);
    expect(remToPx(2)).toBeCloseTo(32, 5);
    expect(remToPx(3.5)).toBeCloseTo(56, 5);
  });
});
