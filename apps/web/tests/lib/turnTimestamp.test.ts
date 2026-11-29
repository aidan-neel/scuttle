/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import { turnTimestamp } from "../../src/components/thread/ThreadTurnList.tsx";
import {
  formatTurnTimestamp,
  shouldShowTurnTimestamp,
  TURN_TIMESTAMP_GAP_MS,
} from "../../src/lib/format.ts";

const expected = (iso: string) =>
  new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(Date.parse(iso));

describe("formatTurnTimestamp", () => {
  test("formats weekday with hour and minute", () => {
    const iso = "2026-11-27T03:02:00";
    expect(formatTurnTimestamp(iso)).toBe(expected(iso));
    expect(formatTurnTimestamp(iso)).toMatch(/\d{1,2}:02/);
  });

  test("returns empty string for invalid input", () => {
    expect(formatTurnTimestamp("not a date")).toBe("");
  });
});

describe("shouldShowTurnTimestamp", () => {
  const base = "2026-11-27T03:02:00.000Z";
  const at = (ms: number) => new Date(Date.parse(base) + ms).toISOString();

  test("shows above the first turn", () => {
    expect(shouldShowTurnTimestamp(undefined, base)).toBe(true);
  });

  test("shows only after a 30 minute gap", () => {
    expect(shouldShowTurnTimestamp(base, at(TURN_TIMESTAMP_GAP_MS - 1))).toBe(false);
    expect(shouldShowTurnTimestamp(base, at(TURN_TIMESTAMP_GAP_MS))).toBe(true);
  });

  test("hides for invalid current timestamps", () => {
    expect(shouldShowTurnTimestamp(base, "bad")).toBe(false);
  });
});

describe("turnTimestamp", () => {
  const turn = (startedAt: string) => ({ startedAt });

  test("labels the first turn and turns after long gaps", () => {
    const turns = [
      turn("2026-11-27T03:02:00.000Z"),
      turn("2026-11-27T03:10:00.000Z"),
      turn("2026-11-27T04:00:00.000Z"),
    ];
    expect(turnTimestamp(turns, 0)).toBe(formatTurnTimestamp("2026-11-27T03:02:00.000Z"));
    expect(turnTimestamp(turns, 1)).toBeUndefined();
    expect(turnTimestamp(turns, 2)).toBe(formatTurnTimestamp("2026-11-27T04:00:00.000Z"));
    expect(turnTimestamp(turns, 3)).toBeUndefined();
  });
});
