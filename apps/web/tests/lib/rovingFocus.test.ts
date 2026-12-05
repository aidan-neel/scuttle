import { describe, expect, test } from "bun:test";
import { rovingIndex } from "../../src/lib/rovingFocus.ts";

describe("rovingIndex", () => {
  test("wraps ArrowDown and ArrowUp at the ends of the list", () => {
    expect(rovingIndex("ArrowDown", 2, 3)).toBe(0);
    expect(rovingIndex("ArrowUp", 0, 3)).toBe(2);
    expect(rovingIndex("ArrowDown", 0, 3)).toBe(1);
  });

  test("starts at the first or last item when no item has focus", () => {
    expect(rovingIndex("ArrowDown", -1, 3)).toBe(0);
    expect(rovingIndex("ArrowUp", -1, 3)).toBe(2);
  });

  test("jumps to the ends on Home and End", () => {
    expect(rovingIndex("Home", 1, 3)).toBe(0);
    expect(rovingIndex("End", 1, 3)).toBe(2);
  });

  test("ignores other keys and empty lists", () => {
    expect(rovingIndex("Enter", 1, 3)).toBeNull();
    expect(rovingIndex("ArrowDown", -1, 0)).toBeNull();
  });
});
