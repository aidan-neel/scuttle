/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import type { ThreadTurn } from "@scuttle/contracts";
import { TurnId } from "@scuttle/shared/ids";
import {
  computeInitialVisibleStart,
  expandVisibleStart,
  groupTurns,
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

describe("groupTurns", () => {
  const turn = (id: string, origin?: "user" | "system"): Pick<ThreadTurn, "id" | "origin"> => ({
    id: TurnId.make(id),
    ...(origin === undefined ? {} : { origin }),
  });
  const ids = (turns: ReadonlyArray<Pick<ThreadTurn, "id" | "origin">>, visibleStart = 0) =>
    groupTurns(turns, visibleStart).map((group) => [
      group.id,
      ...group.turns.map((entry) => entry.turn.id),
    ]);

  test("joins system turns to the prompt before them", () => {
    expect(ids([turn("a"), turn("wake", "system"), turn("b", "user")])).toEqual([
      ["a", "a", "wake"],
      ["b", "b"],
    ]);
  });

  test("starts a group with a leading system turn", () => {
    expect(ids([turn("intro", "system"), turn("a")])).toEqual([
      ["intro", "intro"],
      ["a", "a"],
    ]);
  });

  test("keeps a group's id when its prompt is outside the visible window", () => {
    const turns = [turn("a"), turn("b"), turn("wake", "system"), turn("c")];
    expect(ids(turns, 2)).toEqual([
      ["b", "wake"],
      ["c", "c"],
    ]);
    expect(groupTurns(turns, 2).flatMap((g) => g.turns.map((t) => t.index))).toEqual([2, 3]);
  });
});
