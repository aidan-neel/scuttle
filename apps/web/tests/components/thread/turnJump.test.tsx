import { describe, expect, mock, test } from "bun:test";
import { act } from "react";
import { installStickToBottomDom, makeTurn } from "../../support/stickToBottomHarness.tsx";
import { openTurnList } from "../../support/turnListHarness.tsx";

installStickToBottomDom();

const TURN_COUNT = 60;
const TURN_PX = 400;
const TURNS = Array.from({ length: TURN_COUNT }, (_, index) => makeTurn(`turn-${index + 1}`));

const heights = (): Record<string, number> =>
  Object.fromEntries(TURNS.map((turn) => [turn.id, TURN_PX]));

const openAt = async (turnId: string, strict = false) => {
  const onHandled = mock(() => {});
  const layout = heights();
  const view = await openTurnList(TURNS, layout, { jump: { turnId, onHandled }, strict });
  await view.frame();
  return { view, layout, onHandled };
};

describe("a search hit that opens a long thread", () => {
  test("mounts a turn that the first window leaves above Show earlier messages", async () => {
    const { view } = await openAt("turn-5");

    expect(view.article("turn-5")).not.toBeNull();
  });

  test("scrolls the matched turn to the top of the view instead of the end", async () => {
    const { view, onHandled } = await openAt("turn-5");

    expect(view.turnTop("turn-5")).toBe(0);
    expect(view.showsAtBottom()).toBe(false);
    expect(onHandled).toHaveBeenCalledTimes(1);
  });

  test("highlights the matched turn", async () => {
    const { view } = await openAt("turn-5");

    expect(view.article("turn-5")?.hasAttribute("data-turn-flash")).toBe(true);
  });

  test("keeps the matched turn in place while earlier turns above it get their real heights", async () => {
    const { view } = await openAt("turn-30");
    const showEarlier = [...document.querySelectorAll("button")].find((button) =>
      button.textContent?.startsWith("Show earlier messages"),
    );
    if (showEarlier === undefined) throw new Error("No Show earlier messages button.");

    await act(async () => showEarlier.click());
    await view.frame();
    await view.relevancePass();
    await view.frame();

    expect(view.article("turn-6")).not.toBeNull();
    expect(view.turnTop("turn-30")).toBe(0);
    expect(view.showsAtBottom()).toBe(false);
  });

  test("does not snap back to the end when the newest reply grows", async () => {
    const { view, layout } = await openAt("turn-30");

    layout["turn-60"] = 2_000;
    await view.relevancePass();
    await view.frame();
    await view.frame();

    expect(view.turnTop("turn-30")).toBe(0);
  });
});

describe("a search hit under StrictMode, which mounts effects twice in development", () => {
  test("still lands on the matched turn instead of the end", async () => {
    const { view, layout } = await openAt("turn-5", true);

    layout["turn-60"] = 1_400;
    await view.relevancePass();
    await view.frame();

    expect(view.turnTop("turn-5")).toBe(0);
    expect(view.showsAtBottom()).toBe(false);
  });
});

describe("a second search hit in the thread that is already open", () => {
  test("moves to the new turn and highlights it", async () => {
    const { view } = await openAt("turn-40");
    await view.setJump({ turnId: undefined, onHandled: () => {} });

    const onHandled = mock(() => {});
    await view.setJump({ turnId: "turn-3", onHandled });
    await view.frame();

    expect(onHandled).toHaveBeenCalledTimes(1);
    expect(view.turnTop("turn-3")).toBe(0);
    expect(view.article("turn-3")?.hasAttribute("data-turn-flash")).toBe(true);
  });
});

describe("a search hit that opens a cached copy of the conversation", () => {
  test("waits for the loaded turns, then jumps without the new turns pulling it to the end", async () => {
    const onHandled = mock(() => {});
    const cached = TURNS.slice(0, 50);
    const view = await openTurnList(cached, heights(), {
      jump: { turnId: "turn-55", onHandled, settled: false },
    });

    expect(onHandled).not.toHaveBeenCalled();
    expect(view.showsAtBottom()).toBe(true);

    const scrolledTo: number[] = [];
    const scrollTo = view.box.scrollTo.bind(view.box);
    view.box.scrollTo = (top) => {
      scrolledTo.push(top);
      scrollTo(top);
    };
    await view.load(TURNS, { turnId: "turn-55", onHandled, settled: true });
    await view.frame();
    await view.frame();

    expect(onHandled).toHaveBeenCalledTimes(1);
    expect(view.turnTop("turn-55")).toBe(0);
    const end = view.box.contentHeight - view.box.viewport;
    expect(scrolledTo.filter((top) => top >= end)).toEqual([]);
  });
});

describe("a search hit whose turn is not in the conversation", () => {
  test("drops the request and leaves the thread at its end", async () => {
    const { view, onHandled } = await openAt("turn-missing");

    expect(onHandled).toHaveBeenCalledTimes(1);
    expect(view.box.gap).toBe(0);
    expect(view.showsAtBottom()).toBe(true);
  });
});
