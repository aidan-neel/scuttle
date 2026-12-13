import type { ThreadTurn } from "@scuttle/contracts";
import { AT_BOTTOM_PX, distanceFromBottom, type ScrollBox } from "./autoScroller.ts";

export const STICK_THRESHOLD_PX = 220;
export const UNPIN_SUPPRESS_MS = 800;
export const SCROLL_VERTICAL_PADDING_PX = 60;

export const computeAnchoredTurnMinHeight = (
  viewportHeight: number,
  verticalPaddingPx: number = SCROLL_VERTICAL_PADDING_PX,
): number => Math.max(0, Math.floor(viewportHeight - verticalPaddingPx));

export const isAnchorableTurn = (turn: Pick<ThreadTurn, "origin"> | undefined): boolean =>
  turn !== undefined && turn.origin !== "system";

// The first turn has no history to push out of view, so a minimum height would only add empty scroll.
export const canAnchorTurn = (turns: ReadonlyArray<Pick<ThreadTurn, "origin">>): boolean =>
  turns.length > 1 && isAnchorableTurn(turns.at(-1));

interface PinTransitionInput {
  readonly currentlyPinned: boolean;
  readonly readerScrolling: boolean;
  readonly prevScrollTop: number;
  readonly prevDistanceFromBottom: number;
  readonly scrollTop: number;
  readonly distanceFromBottom: number;
  readonly nowMs: number;
  readonly suppressPinUntilMs: number;
}

/** Only the reader leaves the end. Layout that moves the offset never does. */
export const computeNextPinned = ({
  currentlyPinned,
  readerScrolling,
  prevScrollTop,
  prevDistanceFromBottom,
  scrollTop,
  distanceFromBottom,
  nowMs,
  suppressPinUntilMs,
}: PinTransitionInput): boolean => {
  if (nowMs < suppressPinUntilMs) return false;
  const movedAway = scrollTop < prevScrollTop && distanceFromBottom > prevDistanceFromBottom;
  if (currentlyPinned) return !(readerScrolling && movedAway);
  return scrollTop > prevScrollTop && distanceFromBottom <= STICK_THRESHOLD_PX;
};

interface ResizePinInput {
  readonly viewportShrinkPx: number;
  readonly distanceFromBottom: number;
  readonly overflowPx: number;
}

/**
 * A dock, Peek or tray that grows under the view moves it off the end without the reader
 * scrolling. A view that was at the end before the shrink follows again, as does one with
 * nothing left to scroll.
 */
export const shouldRepinAfterResize = ({
  viewportShrinkPx,
  distanceFromBottom,
  overflowPx,
}: ResizePinInput): boolean =>
  overflowPx <= AT_BOTTOM_PX ||
  (viewportShrinkPx > 0 && distanceFromBottom - viewportShrinkPx <= AT_BOTTOM_PX);

type TrackedTurn = Pick<ThreadTurn, "id" | "origin">;

export interface TurnTrack {
  readonly key: string | undefined;
  readonly lastTurnId: string | null;
  readonly count: number;
}

type TurnChange = "none" | "repin" | "follow";

/**
 * A user or parent-agent prompt always brings the reader to the bottom, also when the server's
 * turn replaces its optimistic copy. A system turn only follows a reader who is already there.
 */
export const classifyTurnChange = (
  prev: TurnTrack,
  next: TurnTrack,
  lastTurn: TrackedTurn | undefined,
): TurnChange => {
  if (prev.key !== next.key || lastTurn === undefined) return "none";
  if (next.lastTurnId === prev.lastTurnId || next.count < prev.count) return "none";
  return isAnchorableTurn(lastTurn) ? "repin" : "follow";
};

/**
 * Room the view has left, as when the reader scrolls up, is given back: `slackPx` is how far the
 * content's end, room included, sits below the end of the view. Lowering it to there never moves
 * anything on screen.
 */
export const relaxedRoomPx = (roomPx: number, slackPx: number): number =>
  Math.max(0, roomPx - Math.max(0, slackPx));

export const SCROLL_KEYS: ReadonlySet<string> = new Set([
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  " ",
  "Tab",
]);

export const consumesKey = (target: EventTarget | null, key: string): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    target.matches("input, textarea, select") ||
    (key === " " && target.matches("button, a, summary, [role=button]")));

/** Where the view last stood, so a scroll event can tell the reader's moves from the view's own. */
export type ScrollMark = ReturnType<typeof makeScrollMark>;

export const makeScrollMark = () => {
  let top = 0;
  let distance = 0;

  return {
    top: () => top,
    distance: () => distance,
    set: (topPx: number, distancePx: number) => {
      top = topPx;
      distance = distancePx;
    },
    record: (el: ScrollBox) => {
      top = el.scrollTop;
      distance = distanceFromBottom(el);
    },
  };
};
