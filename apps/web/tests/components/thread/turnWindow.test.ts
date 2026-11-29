/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import {
  computeInitialVisibleStart,
  expandVisibleStart,
  INITIAL_VISIBLE_TURNS,
  LOAD_EARLIER_BATCH,
} from "../../../src/components/thread/ThreadTurnList.tsx";

describe("turnWindow", () => {
  test("computeInitialVisibleStart returns tail window start across short, exact, and long arrays", () => {
    expect(computeInitialVisibleStart(0, INITIAL_VISIBLE_TURNS)).toBe(0);
    expect(computeInitialVisibleStart(5, INITIAL_VISIBLE_TURNS)).toBe(0);
    expect(computeInitialVisibleStart(23, INITIAL_VISIBLE_TURNS)).toBe(0);
    expect(computeInitialVisibleStart(24, INITIAL_VISIBLE_TURNS)).toBe(0);
    expect(computeInitialVisibleStart(25, INITIAL_VISIBLE_TURNS)).toBe(1);
    expect(computeInitialVisibleStart(200, INITIAL_VISIBLE_TURNS)).toBe(176);
  });

  test("expandVisibleStart steps backward by batchSize and clamps at 0", () => {
    expect(expandVisibleStart(176, LOAD_EARLIER_BATCH)).toBe(152);
    expect(expandVisibleStart(152, LOAD_EARLIER_BATCH)).toBe(128);
    expect(expandVisibleStart(24, LOAD_EARLIER_BATCH)).toBe(0);
    expect(expandVisibleStart(10, LOAD_EARLIER_BATCH)).toBe(0);
    expect(expandVisibleStart(0, LOAD_EARLIER_BATCH)).toBe(0);
  });
});
