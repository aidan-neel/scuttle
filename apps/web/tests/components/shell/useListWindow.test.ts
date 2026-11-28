/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import {
  computeListWindow,
  computeVariableListWindow,
  shouldReuseWindow,
} from "../../../src/components/shell/useListWindow.ts";

function buildOffsets(heights: ReadonlyArray<number>, gap = 0): Float64Array {
  const offsets = new Float64Array(heights.length + 1);
  let acc = 0;
  for (let i = 0; i < heights.length; i += 1) {
    offsets[i] = acc;
    acc += heights[i] ?? 0;
    if (i < heights.length - 1) acc += gap;
  }
  offsets[heights.length] = acc;
  return offsets;
}

describe("computeListWindow", () => {
  test("returns empty window for empty list or non-positive stride", () => {
    expect(computeListWindow(0, 600, 0, 0, 57, 8)).toEqual({ startIndex: 0, endIndex: 0 });
    expect(computeListWindow(200, 600, 0, 0, 57, 8)).toEqual({ startIndex: 0, endIndex: 0 });
    expect(computeListWindow(0, 600, 0, 20, 0, 8)).toEqual({ startIndex: 0, endIndex: 0 });
  });

  test("renders full range when list is shorter than viewport", () => {
    expect(computeListWindow(0, 600, 0, 5, 57, 8)).toEqual({ startIndex: 0, endIndex: 5 });
    expect(computeListWindow(0, 224, 0, 4, 33, 6)).toEqual({ startIndex: 0, endIndex: 4 });
  });

  test("windows scrolled middle and accounts for listOffsetTop", () => {
    expect(computeListWindow(5700, 570, 0, 380, 57, 8)).toEqual({
      startIndex: 92,
      endIndex: 118,
    });
    expect(computeListWindow(6000, 570, 300, 380, 57, 8)).toEqual({
      startIndex: 92,
      endIndex: 118,
    });
  });

  test("clamps overscan at top and bottom of list", () => {
    expect(computeListWindow(57, 570, 0, 380, 57, 8)).toEqual({
      startIndex: 0,
      endIndex: 19,
    });
    expect(computeListWindow(380 * 57 - 570, 570, 0, 380, 57, 8)).toEqual({
      startIndex: 362,
      endIndex: 380,
    });
  });

  test("clamps range when count shrinks below previous scroll offset", () => {
    expect(computeListWindow(5700, 570, 0, 20, 57, 8)).toEqual({
      startIndex: 20,
      endIndex: 20,
    });
    expect(computeListWindow(600, 570, 0, 20, 57, 8)).toEqual({
      startIndex: 2,
      endIndex: 20,
    });
  });

  test("clamps negative overscan and handles list entirely below fold", () => {
    expect(computeListWindow(0, 200, 500, 100, 57, 8)).toEqual({
      startIndex: 0,
      endIndex: 8,
    });
    expect(computeListWindow(570, 570, 0, 100, 57, -3)).toEqual({
      startIndex: 10,
      endIndex: 20,
    });
  });
});

describe("computeVariableListWindow", () => {
  test("returns empty window for empty offsets or non-positive totalHeight", () => {
    expect(computeVariableListWindow(0, 600, 0, [0], 0, 8)).toEqual({
      startIndex: 0,
      endIndex: 0,
      paddingTop: 0,
      paddingBottom: 0,
    });
    expect(computeVariableListWindow(100, 600, 0, [], 0, 8)).toEqual({
      startIndex: 0,
      endIndex: 0,
      paddingTop: 0,
      paddingBottom: 0,
    });
    expect(computeVariableListWindow(0, 600, 0, [0, 0, 0], 0, 8)).toEqual({
      startIndex: 0,
      endIndex: 0,
      paddingTop: 0,
      paddingBottom: 0,
    });
  });

  test("matches uniform computeListWindow and computes exact padding", () => {
    const heights = Array.from({ length: 380 }, () => 57);
    const offsets = buildOffsets(heights, 0);
    const totalHeight = offsets[380] ?? 0;

    expect(computeVariableListWindow(5700, 570, 0, offsets, totalHeight, 8)).toEqual({
      startIndex: 92,
      endIndex: 118,
      paddingTop: 92 * 57,
      paddingBottom: totalHeight - 118 * 57,
    });
    expect(computeVariableListWindow(6000, 570, 300, offsets, totalHeight, 8)).toEqual({
      startIndex: 92,
      endIndex: 118,
      paddingTop: 92 * 57,
      paddingBottom: totalHeight - 118 * 57,
    });
  });

  test("windows mixed parent (56px) and child (32px) rows with 1px gap", () => {
    // 20 groups: 1 parent (56px) + 4 children (32px) => 100 rows total
    const heights: number[] = [];
    for (let i = 0; i < 20; i += 1) {
      heights.push(56, 32, 32, 32, 32);
    }
    const offsets = buildOffsets(heights, 1);
    const totalHeight = offsets[heights.length] ?? 0;

    // Group height = (56 + 1) + 4 * (32 + 1) = 57 + 132 = 189px
    // Scroll to start of group 5 (row 25, offset 5 * 189 = 945), viewport 200px, overscan 0
    // Visible: row 25 (945..1001), 26 (1002..1034), 27 (1035..1067), 28 (1068..1100), 29 (1101..1133), 30 (1134..1190) -> bottom=1145
    const win = computeVariableListWindow(945, 200, 0, offsets, totalHeight, 0);
    expect(win).toEqual({
      startIndex: 25,
      endIndex: 31,
      paddingTop: offsets[25] ?? 0,
      paddingBottom: totalHeight - (offsets[31] ?? 0),
    });

    // With overscan = 2
    const winOverscan = computeVariableListWindow(945, 200, 0, offsets, totalHeight, 2);
    expect(winOverscan).toEqual({
      startIndex: 23,
      endIndex: 33,
      paddingTop: offsets[23] ?? 0,
      paddingBottom: totalHeight - (offsets[33] ?? 0),
    });
  });

  test("handles listOffsetTop, below-fold list, and overscrolled end", () => {
    const heights = [56, 32, 32, 56, 32];
    const offsets = buildOffsets(heights, 1);
    const totalHeight = offsets[heights.length] ?? 0;

    expect(computeVariableListWindow(0, 150, 400, offsets, totalHeight, 2)).toEqual({
      startIndex: 0,
      endIndex: 2,
      paddingTop: 0,
      paddingBottom: totalHeight - (offsets[2] ?? 0),
    });

    expect(computeVariableListWindow(5000, 400, 0, offsets, totalHeight, 2)).toEqual({
      startIndex: 5,
      endIndex: 5,
      paddingTop: totalHeight,
      paddingBottom: 0,
    });
  });

  test("handles boundary landing inside row or gap", () => {
    const offsets = buildOffsets([56, 32, 56], 1); // [0, 57, 90, 146], total = 146
    const totalHeight = offsets[3] ?? 0;

    // top = 56 (in gap between row 0 and row 1), bottom = 90 (top of row 2)
    expect(computeVariableListWindow(56, 34, 0, offsets, totalHeight, 0)).toEqual({
      startIndex: 0,
      endIndex: 2,
      paddingTop: 0,
      paddingBottom: totalHeight - 90,
    });

    // top = 57 (exact top of row 1), bottom = 91 (1px into row 2)
    expect(computeVariableListWindow(57, 34, 0, offsets, totalHeight, 0)).toEqual({
      startIndex: 1,
      endIndex: 3,
      paddingTop: 57,
      paddingBottom: 0,
    });
  });
});

describe("shouldReuseWindow", () => {
  test("reuses window while visible rows stay inside overscan buffer", () => {
    expect(shouldReuseWindow({ startIndex: 0, endIndex: 14 }, 1, 8, 0, 14, 50, 6)).toBe(true);
    expect(shouldReuseWindow({ startIndex: 0, endIndex: 14 }, 4, 12, 0, 18, 50, 6)).toBe(true);
    expect(shouldReuseWindow({ startIndex: 0, endIndex: 14 }, 5, 13, 0, 19, 50, 6)).toBe(false);
  });

  test("re-windows when count shrinks below previous endIndex or span is oversized", () => {
    expect(shouldReuseWindow({ startIndex: 0, endIndex: 24 }, 0, 6, 0, 12, 50, 6)).toBe(false);
    expect(shouldReuseWindow({ startIndex: 0, endIndex: 20 }, 0, 6, 0, 12, 15, 6)).toBe(false);
  });
});
