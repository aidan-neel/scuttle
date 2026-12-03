/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import {
  tabListNarrowed,
  tabListWheelDelta,
} from "../../../src/components/shell/useTabListScroll.ts";

const wheel = (overrides: Partial<Parameters<typeof tabListWheelDelta>[0]> = {}) => ({
  deltaX: 0,
  deltaY: 120,
  deltaMode: 0,
  ctrlKey: false,
  ...overrides,
});

describe("tabListWheelDelta", () => {
  test("turns a vertical wheel into sideways travel when the tabs overflow", () => {
    expect(tabListWheelDelta(wheel(), true)).toBe(120);
    expect(tabListWheelDelta(wheel({ deltaY: -120 }), true)).toBe(-120);
  });

  test("converts line-based wheel steps to pixels", () => {
    expect(tabListWheelDelta(wheel({ deltaY: 3, deltaMode: 1 }), true)).toBe(48);
  });

  test("leaves the event alone when every tab already fits", () => {
    expect(tabListWheelDelta(wheel(), false)).toBeNull();
  });

  test("leaves sideways swipes and zoom gestures to the browser", () => {
    expect(tabListWheelDelta(wheel({ deltaX: 40 }), true)).toBeNull();
    expect(tabListWheelDelta(wheel({ ctrlKey: true }), true)).toBeNull();
    expect(tabListWheelDelta(wheel({ deltaY: 0 }), true)).toBeNull();
  });
});

describe("tabListNarrowed", () => {
  test("is true only when the bar shrinks below its tabs", () => {
    expect(tabListNarrowed(600, 200, 500)).toBe(true);
    expect(tabListNarrowed(600, 550, 500)).toBe(false);
    expect(tabListNarrowed(200, 600, 900)).toBe(false);
    expect(tabListNarrowed(300, 300, 900)).toBe(false);
  });
});
