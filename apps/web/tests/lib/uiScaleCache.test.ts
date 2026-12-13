import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";

type UiScaleModule = typeof import("../../src/lib/uiScale.ts");

let uiScale: UiScaleModule;
let reads = 0;

beforeAll(async () => {
  GlobalRegistrator.register();
  const original: typeof globalThis.getComputedStyle = globalThis.getComputedStyle.bind(globalThis);
  Reflect.set(globalThis, "getComputedStyle", (element: Element) => {
    reads += 1;
    return original(element);
  });
  uiScale = await import("../../src/lib/uiScale.ts");
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

describe("uiScale root font size cache", () => {
  test("reads the computed root font size once across many rem conversions", () => {
    uiScale.resetRootFontSizeCache();
    reads = 0;

    expect(uiScale.remToPx(1)).toBeCloseTo(16, 5);
    expect(uiScale.remToPx(2)).toBeCloseTo(32, 5);
    expect(uiScale.remToPx(3.5)).toBeCloseTo(56, 5);

    expect(reads).toBe(1);
  });

  test("reads it again after the window resizes", () => {
    uiScale.resetRootFontSizeCache();
    reads = 0;
    expect(uiScale.getRootFontSizePx()).toBeCloseTo(16, 5);

    window.dispatchEvent(new Event("resize"));

    expect(uiScale.getRootFontSizePx()).toBeCloseTo(16, 5);
    expect(reads).toBe(2);
  });
});
