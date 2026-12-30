import { expect, test } from "bun:test";
import { act } from "react";
import { trimTurnWindow } from "../../../src/components/thread/turnWindow.ts";
import {
  afterThisTest,
  installStickToBottomDom,
  makeTurn,
} from "../../support/stickToBottomHarness.tsx";
import { openTurnList } from "../../support/turnListHarness.tsx";

installStickToBottomDom();

const TURN_PX = 400;
const TRIM_MS = 60_000;

/** Holds the trim's one-minute timer so a test can let the minute pass. */
const holdTrimTimer = () => {
  const own = window.setTimeout;
  let due: (() => void) | null = null;
  afterThisTest(() => Reflect.set(window, "setTimeout", own));
  Reflect.set(window, "setTimeout", (run: () => void, ms?: number) => {
    if (ms !== TRIM_MS) return own(run, ms);
    due = run;
    return 0;
  });
  return () =>
    act(async () => {
      const run = due;
      due = null;
      run?.();
    });
};

const mounted = () => document.querySelectorAll("article[data-turn-id]").length;

const openWithEveryTurn = async (count: number) => {
  const turns = Array.from({ length: count }, (_, index) => makeTurn(`turn-${index + 1}`));
  const view = await openTurnList(
    turns,
    Object.fromEntries(turns.map((turn) => [turn.id, TURN_PX])),
  );
  await act(async () => {
    view.box.el?.dispatchEvent(new Event("scuttle:reveal-all-turns"));
  });
  await view.frame();
  expect(mounted()).toBe(count);
  return view;
};

test("a thread read at its end for a minute keeps only its newest turns, without moving", async () => {
  const passMinute = holdTrimTimer();
  const view = await openWithEveryTurn(60);
  const before = view.turnTop("turn-60");

  await passMinute();

  expect(mounted()).toBe(24);
  expect(view.turnTop("turn-60")).toBe(before);
  expect(view.box.gap).toBe(0);
  expect(document.body.textContent).toContain("Show earlier messages (36 more)");
  await view.frame();
  expect(view.turnTop("turn-60")).toBe(before);
});

test("a reader who scrolled up keeps every turn", async () => {
  const passMinute = holdTrimTimer();
  const view = await openWithEveryTurn(60);
  await act(async () => {
    view.box.el?.dispatchEvent(new WheelEvent("wheel", { deltaY: -2_000 }));
    view.box.scrollTo(view.box.scrollTop - 2_000);
  });
  await view.frame();

  await passMinute();

  expect(mounted()).toBe(60);
});

test("focus in an old turn keeps it until the focus moves on", async () => {
  const passMinute = holdTrimTimer();
  const view = await openWithEveryTurn(60);
  const old = view.article("turn-3");
  if (old === null) throw new Error("The third turn is not mounted.");
  old.tabIndex = -1;
  old.focus();

  await passMinute();
  expect(mounted()).toBe(60);

  old.blur();
  await passMinute();
  expect(mounted()).toBe(24);
});

test("trimming waits for more than one earlier batch and never drops the turn it must keep", () => {
  const all = { threadId: "t", start: 0, fillTo: 0, eagerFrom: 58, revealedTo: 58 };
  expect(trimTurnWindow(all, 48, -1)).toBe(all);
  expect(trimTurnWindow(all, 60, -1)).toMatchObject({ start: 36, fillTo: 36, eagerFrom: 58 });
  expect(trimTurnWindow(all, 60, 10)).toMatchObject({ start: 10, fillTo: 10 });
  expect(trimTurnWindow(all, 60, 50)).toMatchObject({ start: 36, fillTo: 36 });
  const filling = { ...all, start: 58 };
  expect(trimTurnWindow(filling, 120, -1)).toBe(filling);
});
