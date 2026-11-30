import { describe, expect, it } from "bun:test";
import { measurePanelLayout, nextPanelLayout } from "../../../src/components/thread/panelLayout.ts";

const measure = (width: number, height: number, remPx = 16) =>
  measurePanelLayout({ width, height, remPx });

describe("measurePanelLayout", () => {
  it("puts the panel beside the thread from 45rem of width, at any height", () => {
    expect(measure(720, 300)).toBe("beside");
    expect(measure(719, 300)).toBe("cover");
  });

  it("covers a narrow thread until two 30rem halves fit", () => {
    expect(measure(390, 959)).toBe("cover");
    expect(measure(390, 960)).toBe("stacked");
  });

  it("follows the root font size", () => {
    expect(measure(720, 960, 20)).toBe("cover");
    expect(measure(900, 300, 20)).toBe("beside");
  });
});

describe("nextPanelLayout", () => {
  it("keeps the layout while a keyboard changes the height under a field in use", () => {
    expect(nextPanelLayout("stacked", "cover", true)).toBe("stacked");
    expect(nextPanelLayout("cover", "stacked", true)).toBe("cover");
  });

  it("follows the width at once, and the height when no field is in use", () => {
    expect(nextPanelLayout("stacked", "beside", true)).toBe("beside");
    expect(nextPanelLayout("beside", "cover", true)).toBe("cover");
    expect(nextPanelLayout("stacked", "cover", false)).toBe("cover");
  });
});
