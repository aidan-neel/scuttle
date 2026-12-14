/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import type { ThreadTurn } from "@scuttle/contracts";
import { TurnId } from "@scuttle/shared/ids";
import {
  openCachedTurnWindow,
  rememberCoveredTurns,
  resetCoveredTurnsCache,
} from "../../../src/components/thread/useTurnWindow.ts";
import { groupTurns } from "../../../src/components/thread/ThreadTurnList.tsx";
import {
  computeInitialVisibleStart,
  coverTurnWindow,
  endFill,
  expandVisibleStart,
  FILL_STEP_TURNS,
  FIRST_PAINT_TURNS,
  fillTurnWindow,
  INITIAL_VISIBLE_TURNS,
  isCovering,
  isFilling,
  LOAD_EARLIER_BATCH,
  loadEarlierTurns,
  openTurnWindow,
  rendersEagerly,
  revealTurn,
  type TurnWindow,
  turnsToCover,
  turnWindowFor,
} from "../../../src/components/thread/turnWindow.ts";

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

describe("TurnWindow", () => {
  const filled = (window: TurnWindow): TurnWindow => {
    let next = window;
    while (isFilling(next)) next = fillTurnWindow(next, FILL_STEP_TURNS);
    return next;
  };

  test("opens a long thread on its newest turns and fills back to the first window", () => {
    const opened = openTurnWindow("t", 30);
    expect(opened).toMatchObject({ threadId: "t", start: 30 - FIRST_PAINT_TURNS, fillTo: 6 });
    expect(isFilling(opened)).toBe(true);
  });

  test("opens a thread no longer than the first paint with nothing left to fill", () => {
    expect(isFilling(openTurnWindow("t", 0))).toBe(false);
    expect(openTurnWindow("t", FIRST_PAINT_TURNS)).toMatchObject({ start: 0, fillTo: 0 });
  });

  test("renders the turns it opens with, the ones a cover adds, and every later turn eagerly", () => {
    const covered = coverTurnWindow(openTurnWindow("t", 30), 3);
    expect(covered.start).toBe(25);
    expect([24, 25, 29, 30].map((index) => rendersEagerly(covered, index))).toEqual([
      false,
      true,
      true,
      true,
    ]);
  });

  test("keeps a turn that arrives after the first paint eager once it stops streaming", () => {
    const grown = turnWindowFor(filled(openTurnWindow("t", 30)), "t", 32);
    expect(rendersEagerly(grown, 30)).toBe(true);
    expect(rendersEagerly(grown, 31)).toBe(true);
    expect(rendersEagerly(grown, 27)).toBe(false);
  });

  test("covers no further than the first window", () => {
    const covered = coverTurnWindow(openTurnWindow("t", 30), 100);
    expect(covered.start).toBe(6);
    expect(isFilling(covered)).toBe(false);
  });

  test("stops covering once a fill step has mounted turns, and leaves the first paint as it was", () => {
    const opened = openTurnWindow("t", 30);
    const stepped = fillTurnWindow(opened, FILL_STEP_TURNS);
    expect(isCovering(opened)).toBe(true);
    expect(isCovering(stepped)).toBe(false);
    expect(rendersEagerly(stepped, 27)).toBe(false);
    expect(rendersEagerly(filled(stepped), 28)).toBe(true);
  });

  test("fills in steps and stops at the window the thread used to open with", () => {
    const starts: number[] = [];
    for (let step = openTurnWindow("t", 30); ; step = fillTurnWindow(step, FILL_STEP_TURNS)) {
      starts.push(step.start);
      if (!isFilling(step)) break;
    }
    expect(starts).toEqual([28, 24, 20, 16, 12, 8, 6]);
    expect(filled(openTurnWindow("t", 200)).start).toBe(
      computeInitialVisibleStart(200, INITIAL_VISIBLE_TURNS),
    );
    expect(filled(openTurnWindow("t", 10)).start).toBe(0);
  });

  test("does not move a filled window when asked to fill again", () => {
    const done = filled(openTurnWindow("t", 30));
    expect(fillTurnWindow(done, FILL_STEP_TURNS).start).toBe(done.start);
  });

  test("loads one batch of earlier turns from a filled window and stays filled", () => {
    const earlier = loadEarlierTurns(filled(openTurnWindow("t", 200)));
    expect(earlier.start).toBe(176 - LOAD_EARLIER_BATCH);
    expect(isFilling(earlier)).toBe(false);
    expect(loadEarlierTurns(filled(openTurnWindow("t", 30))).start).toBe(0);
  });

  test("loads earlier turns from the first window's start when the fill has not finished", () => {
    expect(loadEarlierTurns(openTurnWindow("t", 200))).toMatchObject({ start: 152, fillTo: 152 });
  });

  test("offers every unmounted turn as earlier once the fill is ended early", () => {
    const ended = endFill(fillTurnWindow(openTurnWindow("t", 30), FILL_STEP_TURNS));
    expect(isFilling(ended)).toBe(false);
    expect(ended.start).toBe(24);
    expect(loadEarlierTurns(ended).start).toBe(0);
  });

  test("mounts a revealed turn above the window and ends the fill", () => {
    const revealed = revealTurn(openTurnWindow("t", 200), 4);
    expect(revealed).toMatchObject({ start: 4, fillTo: 4 });
    expect(isFilling(revealed)).toBe(false);
    expect(loadEarlierTurns(revealed).start).toBe(0);
  });

  test("renders the turns a jump mounts above a filled window eagerly and leaves the window lazy", () => {
    const revealed = revealTurn(filled(openTurnWindow("t", 30)), 2);
    expect([2, 5, 6, 27, 28].map((index) => rendersEagerly(revealed, index))).toEqual([
      true,
      true,
      false,
      false,
      true,
    ]);
  });

  test("renders every turn a jump mounts while the window is still filling eagerly", () => {
    const revealed = revealTurn(openTurnWindow("t", 200), 4);
    expect([4, 100, 197, 198].every((index) => rendersEagerly(revealed, index))).toBe(true);
  });

  test("renders each batch of earlier turns eagerly and leaves the window lazy", () => {
    const window = filled(openTurnWindow("t", 200));
    const once = loadEarlierTurns(window);
    const twice = loadEarlierTurns(once);
    expect([152, 175, 176].map((index) => rendersEagerly(once, index))).toEqual([
      true,
      true,
      false,
    ]);
    expect([128, 151, 175, 176].map((index) => rendersEagerly(twice, index))).toEqual([
      true,
      true,
      true,
      false,
    ]);
  });

  test("keeps earlier turns eager after a later jump mounts more above them", () => {
    const earlier = loadEarlierTurns(filled(openTurnWindow("t", 200)));
    const jumped = revealTurn(earlier, 10);
    expect([10, 151, 152, 175, 176].map((index) => rendersEagerly(jumped, index))).toEqual([
      true,
      true,
      true,
      true,
      false,
    ]);
  });

  test("leaves the window alone for a turn it already mounts or no turn", () => {
    const opened = openTurnWindow("t", 200);
    expect(revealTurn(opened, 199)).toBe(opened);
    expect(revealTurn(opened, -1)).toBe(opened);
  });

  test("keeps its start when turns are added to the same thread", () => {
    const done = filled(openTurnWindow("t", 30));
    expect(turnWindowFor(done, "t", 31)).toBe(done);
  });

  test("opens a new window when the thread changes", () => {
    const done = filled(openTurnWindow("a", 30));
    expect(turnWindowFor(done, "b", 40)).toEqual(openTurnWindow("b", 40));
  });

  test("renders a turn that arrives after a rewind eagerly", () => {
    const rewound = turnWindowFor(filled(openTurnWindow("t", 10)), "t", 3);
    const grown = turnWindowFor(rewound, "t", 5);
    expect(rendersEagerly(grown, 3)).toBe(true);
    expect(rendersEagerly(grown, 4)).toBe(true);
  });

  test("clamps to the turns that remain when the thread gets shorter", () => {
    const opened = openTurnWindow("t", 30);
    expect(turnWindowFor(opened, "t", 3)).toMatchObject({ start: 3, fillTo: 3 });
    expect(turnWindowFor(opened, "t", 10)).toMatchObject({ start: 10, fillTo: 6 });
  });
});

describe("turnsToCover", () => {
  test("asks for nothing when the mounted turns are as tall as the viewport", () => {
    expect(turnsToCover(2, 800, 800)).toBe(0);
    expect(turnsToCover(2, 1200, 800)).toBe(0);
  });

  test("asks for as many turns as the average mounted turn needs to reach the viewport", () => {
    expect(turnsToCover(2, 200, 800)).toBe(6);
    expect(turnsToCover(2, 790, 800)).toBe(1);
  });

  test("asks for one fill step when nothing mounted has a height yet", () => {
    expect(turnsToCover(0, 0, 800)).toBe(FILL_STEP_TURNS);
    expect(turnsToCover(2, 0, 800)).toBe(FILL_STEP_TURNS);
  });

  test("asks for nothing when the viewport has no height", () => {
    expect(turnsToCover(2, 0, 0)).toBe(0);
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

describe("openCachedTurnWindow", () => {
  test("reopens a revisited thread with its previously measured covering turn count", () => {
    resetCoveredTurnsCache();
    expect(openCachedTurnWindow("t-revisit", 4)).toMatchObject({ start: 2, fillTo: 0 });

    rememberCoveredTurns("t-revisit", 4);
    const reopened = openCachedTurnWindow("t-revisit", 4);
    expect(reopened).toMatchObject({ start: 0, fillTo: 0, eagerFrom: 0 });
    expect(isCovering(reopened)).toBe(false);
    expect(isFilling(reopened)).toBe(false);

    const longReopened = openCachedTurnWindow("t-revisit", 30);
    expect(longReopened).toMatchObject({ start: 26, fillTo: 6, eagerFrom: 26 });
    expect(isFilling(longReopened)).toBe(true);
    resetCoveredTurnsCache();
  });

  test("caps remembered covering turns to the initial visible window and bounds cache size", () => {
    resetCoveredTurnsCache();
    rememberCoveredTurns("t-huge", 100);
    expect(openCachedTurnWindow("t-huge", 40)).toMatchObject({
      start: 40 - INITIAL_VISIBLE_TURNS,
      fillTo: 40 - INITIAL_VISIBLE_TURNS,
    });

    for (let i = 0; i < 80; i += 1) {
      rememberCoveredTurns(`t-${i}`, 5);
    }
    expect(openCachedTurnWindow("t-0", 10)).toMatchObject({ start: 10 - FIRST_PAINT_TURNS });
    expect(openCachedTurnWindow("t-79", 10)).toMatchObject({ start: 5 });
    resetCoveredTurnsCache();
  });
});
