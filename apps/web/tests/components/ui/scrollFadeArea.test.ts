import { describe, expect, test } from "bun:test";
import { scrollEdges, scrollFadeMask } from "../../../src/components/ui/ScrollFadeArea.tsx";

describe("scrollEdges", () => {
  test("shows only the bottom fade at the top of an overflowing list", () => {
    expect(scrollEdges({ scrollTop: 0, scrollHeight: 900, clientHeight: 352 })).toEqual({
      up: false,
      down: true,
    });
  });

  test("shows both fades mid-scroll and only the top fade at the end", () => {
    expect(scrollEdges({ scrollTop: 200, scrollHeight: 900, clientHeight: 352 })).toEqual({
      up: true,
      down: true,
    });
    expect(scrollEdges({ scrollTop: 548, scrollHeight: 900, clientHeight: 352 })).toEqual({
      up: true,
      down: false,
    });
  });

  test("shows no fade when content fits", () => {
    expect(scrollEdges({ scrollTop: 0, scrollHeight: 300, clientHeight: 300 })).toEqual({
      up: false,
      down: false,
    });
  });
});

describe("scrollFadeMask", () => {
  test("returns no mask when nothing overflows", () => {
    expect(scrollFadeMask({ up: false, down: false })).toBeUndefined();
  });

  test("fades only the edges that have more content", () => {
    expect(scrollFadeMask({ up: false, down: true })).toBe(
      "linear-gradient(to bottom, #000 0, #000 calc(100% - 32px), transparent 100%)",
    );
    expect(scrollFadeMask({ up: true, down: false })).toBe(
      "linear-gradient(to bottom, transparent 0, #000 32px, #000 100%)",
    );
  });
});
