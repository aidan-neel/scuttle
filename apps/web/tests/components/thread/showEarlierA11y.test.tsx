import { describe, expect, mock, test } from "bun:test";
import { act } from "react";
import {
  afterThisTest,
  installStickToBottomDom,
  makeTurn,
} from "../../support/stickToBottomHarness.tsx";
import { openTurnList } from "../../support/turnListHarness.tsx";

installStickToBottomDom();

const TURN_PX = 400;
const LAZY = "content-visibility";

const turnsOf = (count: number) =>
  Array.from({ length: count }, (_, index) => makeTurn(`turn-${index + 1}`));

const heightsOf = (turns: ReadonlyArray<{ readonly id: string }>) =>
  Object.fromEntries(turns.map((turn) => [turn.id, TURN_PX]));

const showEarlierButton = () =>
  [...document.querySelectorAll("button")].find((button) =>
    button.textContent?.startsWith("Show earlier messages"),
  ) ?? null;

/** Lets the first window's fill run to its end, one frame and idle task at a time. */
const openFilled = async (count: number) => {
  const turns = turnsOf(count);
  const view = await openTurnList(turns, heightsOf(turns));
  for (let step = 0; step < 20 && showEarlierButton() === null; step += 1) {
    await view.frame();
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  }
  return view;
};

const openAtJump = async (count: number, turnId: string) => {
  const turns = turnsOf(count);
  const view = await openTurnList(turns, heightsOf(turns), {
    jump: { turnId, onHandled: mock(() => {}) },
  });
  await view.frame();
  return view;
};

const activate = async (button: HTMLButtonElement) => {
  button.focus();
  await act(async () => button.click());
};

type SentinelCallback = (entries: ReadonlyArray<{ readonly isIntersecting: boolean }>) => void;

/** Stands in for IntersectionObserver so a test can bring "Show earlier messages" into range. */
const captureSentinel = () => {
  const callbacks: Array<SentinelCallback> = [];
  const original = globalThis.IntersectionObserver;
  afterThisTest(() => Reflect.set(globalThis, "IntersectionObserver", original));
  Reflect.set(
    globalThis,
    "IntersectionObserver",
    class {
      constructor(callback: SentinelCallback) {
        callbacks.push(callback);
      }
      observe() {}
      disconnect() {}
    },
  );
  return () =>
    act(async () => {
      callbacks.at(-1)?.([{ isIntersecting: true }]);
    });
};

describe("Show earlier messages and the keyboard", () => {
  test("is in the plain Tab order with a visible focus ring", async () => {
    await openFilled(30);
    const button = showEarlierButton();

    expect(button?.getAttribute("tabindex")).toBe("0");
    expect(button?.className).toContain("focus-visible:shadow-focus");
  });

  test("keeps focus on itself while earlier turns remain", async () => {
    await openFilled(60);
    const button = showEarlierButton();
    if (button === null) throw new Error("No Show earlier messages button.");

    await activate(button);

    expect(showEarlierButton()).toBe(button);
    expect(document.activeElement).toBe(button);
  });

  test("moves focus to the first turn when it reveals the last batch and goes away", async () => {
    const view = await openFilled(30);
    const button = showEarlierButton();
    if (button === null) throw new Error("No Show earlier messages button.");

    await activate(button);

    expect(showEarlierButton()).toBeNull();
    expect(document.activeElement).toBe(view.article("turn-1"));
  });

  test("leaves the first turn unfocusable once focus moves on from it", async () => {
    const view = await openFilled(30);
    const button = showEarlierButton();
    if (button === null) throw new Error("No Show earlier messages button.");
    await activate(button);

    view.article("turn-1")?.blur();

    expect(view.article("turn-1")?.hasAttribute("tabindex")).toBe(false);
  });

  test("moves focus to the first turn when scrolling it into range reveals the last batch", async () => {
    const reachSentinel = captureSentinel();
    const view = await openFilled(30);
    showEarlierButton()?.focus();

    await reachSentinel();

    expect(showEarlierButton()).toBeNull();
    expect(document.activeElement).toBe(view.article("turn-1"));
  });
});

describe("Show earlier messages and keyboard focus", () => {
  const tabOnto = (button: HTMLButtonElement) => {
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    button.focus();
  };

  const scrollRoot = () => document.querySelector<HTMLElement>("[data-at-bottom]");

  test("does not load a batch when Tab focus scrolls the button into range", async () => {
    const reachSentinel = captureSentinel();
    await openFilled(30);
    const button = showEarlierButton();
    if (button === null) throw new Error("No Show earlier messages button.");

    tabOnto(button);
    await reachSentinel();

    expect(showEarlierButton()).toBe(button);
  });

  test("loads the held batch when the reader wheels after Tab focus", async () => {
    const reachSentinel = captureSentinel();
    const view = await openFilled(30);
    const button = showEarlierButton();
    if (button === null) throw new Error("No Show earlier messages button.");
    tabOnto(button);
    await reachSentinel();

    await act(async () => {
      scrollRoot()?.dispatchEvent(new WheelEvent("wheel", { deltaY: -120, bubbles: true }));
    });

    expect(showEarlierButton()).toBeNull();
    expect(document.activeElement).toBe(view.article("turn-1"));
  });

  test("loads the held batch when the reader presses PageUp after Tab focus", async () => {
    const reachSentinel = captureSentinel();
    await openFilled(30);
    const button = showEarlierButton();
    if (button === null) throw new Error("No Show earlier messages button.");
    tabOnto(button);
    await reachSentinel();

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "PageUp", bubbles: true }));
    });

    expect(showEarlierButton()).toBeNull();
  });

  test("loads a later intersection once the reader has scrolled since the Tab", async () => {
    const reachSentinel = captureSentinel();
    await openFilled(30);
    const button = showEarlierButton();
    if (button === null) throw new Error("No Show earlier messages button.");
    tabOnto(button);
    await act(async () => {
      scrollRoot()?.dispatchEvent(new WheelEvent("wheel", { deltaY: -120, bubbles: true }));
    });

    await reachSentinel();

    expect(showEarlierButton()).toBeNull();
  });
});

describe("turns the reader asks for render eagerly", () => {
  test("renders the batch Show earlier messages mounts without content-visibility", async () => {
    const view = await openFilled(30);
    const button = showEarlierButton();
    if (button === null) throw new Error("No Show earlier messages button.");

    await activate(button);

    for (const id of ["turn-1", "turn-4", "turn-6"]) {
      expect(view.articleClass(id)).not.toContain(LAZY);
    }
  });

  test("renders the turns a search jump mounts above the window without content-visibility", async () => {
    const view = await openFilled(30);

    await view.setJump({ turnId: "turn-2", onHandled: mock(() => {}) });

    for (const id of ["turn-2", "turn-4", "turn-6"]) {
      expect(view.articleClass(id)).not.toContain(LAZY);
    }
  });

  test("renders every turn a jump into a cold thread mounts without content-visibility", async () => {
    const view = await openAtJump(60, "turn-5");

    for (const id of ["turn-5", "turn-20", "turn-58"]) {
      expect(view.articleClass(id)).not.toContain(LAZY);
    }
  });
});
