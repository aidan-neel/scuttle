import { describe, expect, test } from "bun:test";
import {
  clampView,
  clickScale,
  FIT_VIEW,
  maxScale,
  STAGE_CENTER,
  wheelFactor,
  zoomPercent,
  zoomTo,
  type ZoomBounds,
} from "../../src/lib/imageZoom.ts";

/** A contact sheet: far wider than tall, shown at a quarter of its real size. */
const SHEET: ZoomBounds = {
  stageWidth: 1000,
  stageHeight: 600,
  fitWidth: 1000,
  fitHeight: 200,
  naturalWidth: 4000,
};

describe("zoomTo", () => {
  test("keeps the spot under the pointer still", () => {
    const point = { x: 300, y: 0 };
    const view = zoomTo(FIT_VIEW, 4, point, SHEET);
    expect((point.x - view.x) / view.scale).toBeCloseTo(300);
  });

  test("never shrinks below the fitted view, and lands on it exactly", () => {
    const zoomed = zoomTo(FIT_VIEW, 4, { x: 300, y: 50 }, SHEET);
    expect(zoomTo(zoomed, 0.2, { x: 10, y: 10 }, SHEET)).toEqual(FIT_VIEW);
    expect(zoomTo(zoomed, 1.005, STAGE_CENTER, SHEET)).toEqual(FIT_VIEW);
  });

  test("stops at the largest zoom", () => {
    expect(zoomTo(FIT_VIEW, 999, STAGE_CENTER, SHEET).scale).toBe(maxScale(SHEET));
  });
});

describe("clampView", () => {
  test("stops a drag at the picture's edge", () => {
    expect(clampView({ scale: 2, x: 9999, y: -9999 }, SHEET)).toEqual({ scale: 2, x: 500, y: 0 });
  });
});

describe("scales", () => {
  test("a click reaches real pixels on a picture that was shrunk to fit", () => {
    expect(clickScale(SHEET)).toBe(4);
    expect(zoomPercent(4, SHEET)).toBe(100);
  });

  test("a click still zooms a small picture", () => {
    expect(clickScale({ ...SHEET, naturalWidth: 1000 })).toBe(2.5);
  });
});

describe("wheelFactor", () => {
  test("wheel up zooms in, wheel down zooms out by the same amount", () => {
    const up = wheelFactor({ deltaY: -100, deltaMode: 0, ctrlKey: false });
    const down = wheelFactor({ deltaY: 100, deltaMode: 0, ctrlKey: false });
    expect(up).toBeGreaterThan(1);
    expect(up * down).toBeCloseTo(1);
  });

  test("a trackpad pinch moves faster than the same scroll", () => {
    const pinch = wheelFactor({ deltaY: -10, deltaMode: 0, ctrlKey: true });
    expect(pinch).toBeGreaterThan(wheelFactor({ deltaY: -10, deltaMode: 0, ctrlKey: false }));
  });
});
