/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { createBlockResizeFilter, observedBlockSize } from "../../src/lib/resizeFilter.ts";

const makeEntry = (target: Element, inlineSize: number, blockSize: number): ResizeObserverEntry =>
  ({
    target,
    borderBoxSize: [{ inlineSize, blockSize }],
    contentRect: { width: inlineSize, height: blockSize },
  }) as unknown as ResizeObserverEntry;

describe("createBlockResizeFilter", () => {
  test("passes the initial observation and vertical resizes, but skips horizontal-only resizes", () => {
    const filter = createBlockResizeFilter();
    const canvas = {} as Element;
    const dock = {} as Element;

    expect(filter([makeEntry(canvas, 1020, 800), makeEntry(dock, 1020, 120)])).toBe(true);
    expect(filter([makeEntry(canvas, 1272, 800), makeEntry(dock, 1272, 120)])).toBe(false);
    expect(filter([makeEntry(canvas, 1140, 800)])).toBe(false);
    expect(filter([makeEntry(canvas, 1140, 800), makeEntry(dock, 1140, 164)])).toBe(true);
    expect(filter([makeEntry(canvas, 1272, 800)])).toBe(false);
    expect(filter([makeEntry(canvas, 1272, 720)])).toBe(true);
  });

  test("passes empty or unchanged-dimension notifications so manual triggers still settle", () => {
    const filter = createBlockResizeFilter();
    const target = {} as Element;

    expect(filter([])).toBe(true);
    expect(filter([makeEntry(target, 800, 600)])).toBe(true);
    expect(filter([makeEntry(target, 800, 600)])).toBe(true);
  });

  test("extracts the matching target block size without forcing DOM reads", () => {
    const first = {} as Element;
    const second = {} as Element;
    const missing = {} as Element;
    const entries = [makeEntry(first, 800, 420), makeEntry(second, 800, 128)];

    expect(observedBlockSize(entries, first)).toBe(420);
    expect(observedBlockSize(entries, second)).toBe(128);
    expect(observedBlockSize(entries, missing)).toBeUndefined();
  });
});
