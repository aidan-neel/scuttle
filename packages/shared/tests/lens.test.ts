import { describe, expect, it } from "bun:test";
import {
  DEFAULT_LENS_SHORTCUT,
  formatLensPrompt,
  isDragLargeEnough,
  lensFileName,
  MIN_LENS_BOX_PX,
  normalizeDragRect,
  placeLensTextbox,
  renumberLensBoxes,
} from "../src/lens.ts";

describe("Lens constants", () => {
  it("uses mod+shift+space and a 10px minimum box", () => {
    expect(DEFAULT_LENS_SHORTCUT).toBe("mod+shift+space");
    expect(MIN_LENS_BOX_PX).toBe(10);
  });
});

describe("normalizeDragRect", () => {
  const stage = { width: 200, height: 100 };

  it("normalizes a forward drag", () => {
    expect(normalizeDragRect({ x: 20, y: 10 }, { x: 120, y: 60 }, stage)).toEqual({
      x: 0.1,
      y: 0.1,
      width: 0.5,
      height: 0.5,
    });
  });

  it("normalizes a reverse drag in any direction", () => {
    expect(normalizeDragRect({ x: 120, y: 60 }, { x: 20, y: 10 }, stage)).toEqual({
      x: 0.1,
      y: 0.1,
      width: 0.5,
      height: 0.5,
    });
  });

  it("clamps points to the stage bounds", () => {
    expect(normalizeDragRect({ x: -30, y: -5 }, { x: 260, y: 130 }, stage)).toEqual({
      x: 0,
      y: 0,
      width: 1,
      height: 1,
    });
  });

  it("returns an empty rect for a degenerate stage", () => {
    expect(normalizeDragRect({ x: 0, y: 0 }, { x: 10, y: 10 }, { width: 0, height: 100 })).toEqual({
      x: 0,
      y: 0,
      width: 0,
      height: 0,
    });
  });
});

describe("isDragLargeEnough", () => {
  it("requires the minimum size on both axes", () => {
    expect(isDragLargeEnough({ x: 0, y: 0 }, { x: 10, y: 10 })).toBe(true);
    expect(isDragLargeEnough({ x: 0, y: 0 }, { x: 9, y: 10 })).toBe(false);
    expect(isDragLargeEnough({ x: 0, y: 0 }, { x: 10, y: 9 })).toBe(false);
    expect(isDragLargeEnough({ x: 20, y: 20 }, { x: 5, y: 5 }, 15)).toBe(true);
  });
});

describe("renumberLensBoxes", () => {
  it("assigns contiguous 1-based indices while preserving fields", () => {
    const boxes = [
      { id: "a", index: 4, x: 0.1, y: 0.2, width: 0.3, height: 0.4, note: "first" },
      { id: "b", index: 9, x: 0.5, y: 0.6, width: 0.1, height: 0.1, note: "" },
    ];
    expect(renumberLensBoxes(boxes)).toEqual([
      { ...boxes[0]!, index: 1 },
      { ...boxes[1]!, index: 2 },
    ]);
  });
});

describe("placeLensTextbox", () => {
  const viewport = { width: 1000, height: 800 };
  const card = { width: 280, height: 140 };

  it("prefers below the box when there is room", () => {
    expect(placeLensTextbox({ x: 100, y: 100, width: 200, height: 100 }, viewport, card)).toEqual({
      left: 100,
      top: 210,
      placement: "bottom",
    });
  });

  it("places below when the bottom still fits", () => {
    const result = placeLensTextbox({ x: 100, y: 500, width: 200, height: 100 }, viewport, card);
    expect(result.placement).toBe("bottom");
    expect(result.top).toBe(610);
  });

  it("moves above when the box sits at the bottom edge", () => {
    const result = placeLensTextbox({ x: 100, y: 650, width: 200, height: 140 }, viewport, card);
    expect(result.placement).toBe("top");
    expect(result.top).toBe(500);
  });

  it("moves to the side when neither above nor below fits", () => {
    const shortViewport = { width: 1000, height: 300 };
    const result = placeLensTextbox(
      { x: 100, y: 120, width: 200, height: 80 },
      shortViewport,
      card,
    );
    expect(result.placement).toBe("right");
    expect(result.left).toBe(310);
  });

  it("clamps a bottom placement inside the viewport near the right edge", () => {
    const result = placeLensTextbox({ x: 900, y: 100, width: 80, height: 80 }, viewport, card);
    expect(result).toEqual({ left: 712, top: 190, placement: "bottom" });
  });

  it("clamps to the left side when the right side does not fit", () => {
    const shortViewport = { width: 1000, height: 300 };
    const result = placeLensTextbox(
      { x: 700, y: 120, width: 200, height: 80 },
      shortViewport,
      card,
    );
    expect(result.placement).toBe("left");
    expect(result.left).toBe(410);
  });

  it("keeps the card inside a viewport smaller than the card", () => {
    const result = placeLensTextbox(
      { x: 10, y: 10, width: 20, height: 20 },
      { width: 120, height: 80 },
      card,
    );
    expect(result.left).toBe(8);
    expect(result.top).toBe(8);
  });
});

describe("formatLensPrompt", () => {
  it("formats header and numbered notes", () => {
    expect(
      formatLensPrompt({
        appName: "Chrome",
        windowTitle: "Dashboard",
        boxes: [
          { index: 1, note: "  Button is misaligned  " },
          { index: 2, note: "" },
        ],
      }),
    ).toBe("[Lens: Chrome — Dashboard]\n\n1. Button is misaligned\n2. (highlighted region)");
  });

  it("dedupes a window title matching the app name and ignores an empty title", () => {
    expect(
      formatLensPrompt({
        appName: "Chrome",
        windowTitle: "Chrome",
        boxes: [{ index: 1, note: "note" }],
      }),
    ).toBe("[Lens: Chrome]\n\n1. note");
    expect(
      formatLensPrompt({
        appName: "Chrome",
        windowTitle: "   ",
        boxes: [{ index: 1, note: "note" }],
      }),
    ).toBe("[Lens: Chrome]\n\n1. note");
  });

  it("uses only the window title when the app name is empty", () => {
    expect(
      formatLensPrompt({
        appName: "",
        windowTitle: "Dashboard",
        boxes: [{ index: 1, note: "note" }],
      }),
    ).toBe("[Lens: Dashboard]\n\n1. note");
  });

  it("returns only the header when there are no boxes", () => {
    expect(
      formatLensPrompt({
        appName: "Chrome",
        windowTitle: "Dashboard",
        boxes: [],
      }),
    ).toBe("[Lens: Chrome — Dashboard]");
  });

  it("falls back to Captured screenshot when header and boxes are empty", () => {
    expect(formatLensPrompt({ appName: "", windowTitle: "", boxes: [] })).toBe(
      "Captured screenshot.",
    );
    expect(
      formatLensPrompt({
        appName: "Chrome",
        windowTitle: "Dashboard",
        boxes: [{ index: 1, note: "note" }],
      }),
    ).toBe("[Lens: Chrome — Dashboard]\n\n1. note");
  });
});

describe("lensFileName", () => {
  it("builds a sanitized png file name from app and timestamp", () => {
    expect(lensFileName("Google Chrome", "2026-12-16T10:20:30.123Z")).toBe(
      "lens-google-chrome-20261216T102030123Z.png",
    );
  });

  it("falls back to capture for empty app names and invalid timestamps", () => {
    expect(lensFileName("   ", "")).toBe("lens-capture-capture.png");
    expect(lensFileName("My/App: Beta", "not a date!")).toBe("lens-my-app-beta-not-a-date.png");
  });
});
