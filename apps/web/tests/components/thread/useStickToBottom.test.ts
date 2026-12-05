import { describe, expect, test } from "bun:test";
import { TurnId } from "@scuttle/shared/ids";
import {
  canAnchorTurn,
  classifyTurnChange,
  computeAnchoredTurnMinHeight,
  computeNextPinned,
  isAnchorableTurn,
  SCROLL_VERTICAL_PADDING_PX,
  STICK_THRESHOLD_PX,
  shouldRepinAfterResize,
  type TurnTrack,
  UNPIN_SUPPRESS_MS,
} from "../../../src/components/thread/useStickToBottom.ts";

describe("computeNextPinned", () => {
  test("unpins immediately when user scrolls upward even within STICK_THRESHOLD_PX", () => {
    expect(
      computeNextPinned({
        currentlyPinned: true,
        readerScrolling: true,
        prevScrollTop: 1000,
        prevDistanceFromBottom: 0,
        scrollTop: 950,
        distanceFromBottom: 50,
        nowMs: 1000,
        suppressPinUntilMs: 0,
      }),
    ).toBe(false);
  });

  test("stays pinned when layout moves the view up without the reader scrolling", () => {
    expect(
      computeNextPinned({
        currentlyPinned: true,
        readerScrolling: false,
        prevScrollTop: 386,
        prevDistanceFromBottom: 0,
        scrollTop: 383,
        distanceFromBottom: 3,
        nowMs: 1000,
        suppressPinUntilMs: 0,
      }),
    ).toBe(true);
  });

  test("stays pinned when collapsing content clamps scrollTop downward while remaining at bottom", () => {
    expect(
      computeNextPinned({
        currentlyPinned: true,
        readerScrolling: false,
        prevScrollTop: 1600,
        prevDistanceFromBottom: 0,
        scrollTop: 1320,
        distanceFromBottom: 0,
        nowMs: 1000,
        suppressPinUntilMs: 0,
      }),
    ).toBe(true);
  });

  test("stays unpinned during smooth jump suppression window even within threshold", () => {
    const suppressUntil = 1000 + UNPIN_SUPPRESS_MS;
    expect(
      computeNextPinned({
        currentlyPinned: false,
        readerScrolling: false,
        prevScrollTop: 1000,
        prevDistanceFromBottom: 0,
        scrollTop: 980,
        distanceFromBottom: 20,
        nowMs: 1100,
        suppressPinUntilMs: suppressUntil,
      }),
    ).toBe(false);

    expect(
      computeNextPinned({
        currentlyPinned: false,
        readerScrolling: false,
        prevScrollTop: 980,
        prevDistanceFromBottom: 20,
        scrollTop: 990,
        distanceFromBottom: 10,
        nowMs: 1200,
        suppressPinUntilMs: suppressUntil,
      }),
    ).toBe(false);
  });

  test("stays unpinned after suppress window unless user scrolls downward near bottom", () => {
    expect(
      computeNextPinned({
        currentlyPinned: false,
        readerScrolling: false,
        prevScrollTop: 900,
        prevDistanceFromBottom: 100,
        scrollTop: 900,
        distanceFromBottom: 100,
        nowMs: 2500,
        suppressPinUntilMs: 1800,
      }),
    ).toBe(false);

    expect(
      computeNextPinned({
        currentlyPinned: false,
        readerScrolling: false,
        prevScrollTop: 900,
        prevDistanceFromBottom: 280,
        scrollTop: 960,
        distanceFromBottom: STICK_THRESHOLD_PX,
        nowMs: 2500,
        suppressPinUntilMs: 1800,
      }),
    ).toBe(true);
  });

  test("stays pinned when content grows past the threshold while the reader stays put", () => {
    expect(
      computeNextPinned({
        currentlyPinned: true,
        readerScrolling: false,
        prevScrollTop: 1550,
        prevDistanceFromBottom: 0,
        scrollTop: 1550,
        distanceFromBottom: STICK_THRESHOLD_PX + 180,
        nowMs: 3000,
        suppressPinUntilMs: 0,
      }),
    ).toBe(true);
  });

  test("stays pinned while streaming grows content and keeps scrollTop non-decreasing", () => {
    expect(
      computeNextPinned({
        currentlyPinned: true,
        readerScrolling: false,
        prevScrollTop: 1200,
        prevDistanceFromBottom: 0,
        scrollTop: 1260,
        distanceFromBottom: 0,
        nowMs: 3000,
        suppressPinUntilMs: 0,
      }),
    ).toBe(true);
  });
});

describe("computeAnchoredTurnMinHeight", () => {
  test("reserves viewport height minus scroll container padding and clamps at zero", () => {
    expect(computeAnchoredTurnMinHeight(800)).toBe(800 - SCROLL_VERTICAL_PADDING_PX);
    expect(computeAnchoredTurnMinHeight(640.8, 60)).toBe(580);
    expect(computeAnchoredTurnMinHeight(40, 60)).toBe(0);
  });

  test("skips system turns so agent onboarding keeps the hero visible", () => {
    expect(isAnchorableTurn(undefined)).toBe(false);
    expect(isAnchorableTurn({ origin: "system" })).toBe(false);
    expect(isAnchorableTurn({ origin: "user" })).toBe(true);
    expect(isAnchorableTurn({})).toBe(true);
  });
});

describe("canAnchorTurn", () => {
  test("leaves a thread's first turn unanchored so a fresh worker page has no empty scroll", () => {
    expect(canAnchorTurn([{}])).toBe(false);
  });

  test("anchors a later prompt, whether the user or a parent agent sent it, but not a system turn", () => {
    expect(canAnchorTurn([{}, { origin: "user" }])).toBe(true);
    expect(canAnchorTurn([{}, { origin: "agent" }])).toBe(true);
    expect(canAnchorTurn([{}, { origin: "system" }])).toBe(false);
  });
});

describe("classifyTurnChange", () => {
  const track = (lastTurnId: string | null, count: number, key = "thread-1"): TurnTrack => ({
    key,
    lastTurnId,
    count,
  });
  const turn = (id: string, origin?: "user" | "system" | "agent") => ({
    id: TurnId.make(id),
    ...(origin === undefined ? {} : { origin }),
  });

  test("re-pins for a thread's first prompt", () => {
    expect(classifyTurnChange(track(null, 0), track("a", 1), turn("a"))).toBe("repin");
  });

  test("re-pins for a steer or parent prompt appended while another turn runs", () => {
    expect(classifyTurnChange(track("a", 1), track("b", 2), turn("b", "user"))).toBe("repin");
    expect(classifyTurnChange(track("a", 1), track("b", 2), turn("b", "agent"))).toBe("repin");
  });

  test("re-pins when the server's turn replaces the optimistic one", () => {
    expect(classifyTurnChange(track("temp", 2), track("b", 2), turn("b"))).toBe("repin");
  });

  test("only follows a system turn, including a thread's first one", () => {
    expect(classifyTurnChange(track(null, 0), track("a", 1), turn("a", "system"))).toBe("follow");
    expect(classifyTurnChange(track("a", 1), track("b", 2), turn("b", "system"))).toBe("follow");
  });

  test("ignores streaming updates, rewinds and thread switches", () => {
    expect(classifyTurnChange(track("a", 1), track("a", 1), turn("a"))).toBe("none");
    expect(classifyTurnChange(track("b", 2), track("a", 1), turn("a"))).toBe("none");
    expect(classifyTurnChange(track("b", 2), track(null, 0), undefined)).toBe("none");
    expect(
      classifyTurnChange(track("a", 1, "thread-1"), track("c", 3, "thread-2"), turn("c")),
    ).toBe("none");
  });
});

describe("shouldRepinAfterResize", () => {
  test("re-pins a view that sat at the end before the dock grew over it", () => {
    expect(
      shouldRepinAfterResize({ viewportShrinkPx: 180, distanceFromBottom: 180, overflowPx: 1_580 }),
    ).toBe(true);
  });

  test("leaves a reader who scrolled up unpinned when the dock grows over the view", () => {
    expect(
      shouldRepinAfterResize({ viewportShrinkPx: 180, distanceFromBottom: 580, overflowPx: 1_580 }),
    ).toBe(false);
  });

  test("leaves a reader who scrolled up unpinned when the view grows taller", () => {
    expect(
      shouldRepinAfterResize({
        viewportShrinkPx: -180,
        distanceFromBottom: 220,
        overflowPx: 1_220,
      }),
    ).toBe(false);
  });

  test("re-pins a view whose content no longer overflows", () => {
    expect(
      shouldRepinAfterResize({ viewportShrinkPx: 0, distanceFromBottom: 0, overflowPx: 0 }),
    ).toBe(true);
  });
});
