import type { ThreadTurn } from "@scuttle/contracts";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  AT_BOTTOM_PX,
  carriedScrollPx,
  distanceFromBottom,
  makeAutoScroller,
} from "./autoScroller.ts";

export const STICK_THRESHOLD_PX = 220;
export const UNPIN_SUPPRESS_MS = 800;
export const SCROLL_VERTICAL_PADDING_PX = 60;
export const OPEN_SETTLE_MS = 600;
const READER_INPUT_MS = 300;
const SETTLE_WATCH = { subtree: true, childList: true, attributeFilter: ["style", "class"] };
const SCROLL_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  " ",
  "Tab",
]);

/**
 * For a list that mounts content above the reader. WebKit has no CSS scroll anchoring, so the
 * scroll offset has to follow the added height by hand.
 */
export interface ScrollHold {
  /** A resize above the reader is only corrected later while the view follows the bottom. */
  readonly isPinned: () => boolean;
  /** Runs `prepend`, which must commit before it returns, and keeps the reader on the same content. */
  readonly keepPlace: (prepend: () => void) => void;
}

interface StickToBottom {
  readonly isAtBottom: boolean;
  readonly scrollToBottom: () => void;
  readonly unpin: () => void;
  readonly anchoredTurnId: string | null;
  readonly anchoredTurnMinHeightPx: number;
  readonly scrollHold: ScrollHold;
}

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

const prefersSmooth = () => !window.matchMedia("(prefers-reduced-motion: reduce)").matches;

const consumesKey = (target: EventTarget | null, key: string) =>
  target instanceof HTMLElement &&
  (target.isContentEditable ||
    target.matches("input, textarea, select") ||
    (key === " " && target.matches("button, a[href], summary, [role=button]")));

export function useStickToBottom(
  scrollRef: RefObject<HTMLDivElement | null>,
  contentRef: RefObject<HTMLDivElement | null> | undefined,
  turns: ReadonlyArray<ThreadTurn>,
  resetKey?: string,
): StickToBottom {
  const lastTurn = turns.at(-1);
  const lastTurnId = lastTurn?.id ?? null;
  const lastTurnAnchorable = canAnchorTurn(turns);
  const lastTurnRunning = lastTurnAnchorable && lastTurn?.status === "running";

  const [isAtBottom, setIsAtBottom] = useState(true);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [anchor, setAnchor] = useState<{
    readonly key: string | undefined;
    readonly turnId: string | null;
  }>(() => ({
    key: resetKey,
    turnId: lastTurnRunning ? lastTurnId : null,
  }));

  const pinnedRef = useRef(true);
  const touchingRef = useRef(false);
  const pressingRef = useRef(false);
  const readerInputAtRef = useRef(Number.NEGATIVE_INFINITY);
  const pendingScrollRef = useRef(false);
  const prevScrollTopRef = useRef(0);
  const prevDistanceRef = useRef(0);
  const suppressPinUntilRef = useRef(0);
  const easeFromMsRef = useRef(0);
  const prevTrackRef = useRef<TurnTrack>({ key: resetKey, lastTurnId, count: turns.length });
  const hasTurns = turns.length > 0;

  const [scroller] = useState(() =>
    makeAutoScroller((el) => {
      prevScrollTopRef.current = el.scrollTop;
      prevDistanceRef.current = distanceFromBottom(el);
      setIsAtBottom(prevDistanceRef.current <= AT_BOTTOM_PX);
    }),
  );

  // Content that settles right after a conversation opens lands instead of scrolling into view.
  const followSmoothly = () => prefersSmooth() && performance.now() >= easeFromMsRef.current;

  // Chromium's scroll anchoring moves a view resting at the bottom to the new bottom during
  // layout, before paint. Putting it back lets the follow ease there instead.
  const followToBottom = (el: HTMLDivElement) => {
    const smooth = followSmoothly();
    const anchored =
      !scroller.isActive() &&
      prevDistanceRef.current <= 1 &&
      el.scrollTop > prevScrollTopRef.current + 1;
    if (smooth && anchored) el.scrollTop = prevScrollTopRef.current;
    scroller.toBottom(el, smooth);
  };

  const [scrollHold] = useState<ScrollHold>(() => ({
    isPinned: () => pinnedRef.current,
    keepPlace: (prepend) => {
      const el = scrollRef.current;
      if (!el) {
        prepend();
        return;
      }
      const before = { height: el.scrollHeight, top: el.scrollTop };
      prepend();
      const delta = el.scrollHeight - before.height;
      if (delta > 0) el.scrollTop = before.top + delta;
      // Without this the correction reads as the reader scrolling down, which pins them again.
      prevScrollTopRef.current = el.scrollTop;
      prevDistanceRef.current = distanceFromBottom(el);
    },
  }));

  const anchoredTurnId =
    anchor.key === resetKey ? anchor.turnId : lastTurnRunning ? lastTurnId : null;
  const anchoredTurnMinHeightPx =
    anchoredTurnId !== null ? computeAnchoredTurnMinHeight(viewportHeight) : 0;

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const syncHeight = () => {
      const next = el.clientHeight;
      setViewportHeight((prev) => (prev === next ? prev : next));
    };
    syncHeight();
    const observer = new ResizeObserver(syncHeight);
    observer.observe(el);
    return () => observer.disconnect();
  }, [resetKey, scrollRef]);

  useLayoutEffect(() => {
    const prev = prevTrackRef.current;
    const next: TurnTrack = { key: resetKey, lastTurnId, count: turns.length };
    prevTrackRef.current = next;

    if (prev.key !== resetKey) {
      setAnchor({ key: resetKey, turnId: lastTurnRunning ? lastTurnId : null });
      return;
    }

    const change = classifyTurnChange(prev, next, lastTurn);
    if (change === "none" || (change === "follow" && !pinnedRef.current)) return;
    pinnedRef.current = true;
    suppressPinUntilRef.current = 0;
    pendingScrollRef.current = true;
    if (lastTurnAnchorable) setAnchor({ key: resetKey, turnId: lastTurnId });
  }, [lastTurn, lastTurnAnchorable, lastTurnId, lastTurnRunning, resetKey, turns.length]);

  // Runs after the anchor's minimum height is in the DOM, so the scroll targets the new bottom.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (!el || !pendingScrollRef.current) return;
    if (lastTurnAnchorable && anchoredTurnId !== lastTurnId) return;
    pendingScrollRef.current = false;
    followToBottom(el);
  }, [
    anchoredTurnId,
    anchoredTurnMinHeightPx,
    lastTurnAnchorable,
    lastTurnId,
    scroller,
    scrollRef,
  ]);

  useLayoutEffect(() => {
    easeFromMsRef.current = performance.now() + OPEN_SETTLE_MS;
    const el = scrollRef.current;
    if (!el) return;
    pinnedRef.current = true;
    pendingScrollRef.current = false;
    scroller.cancel();
    suppressPinUntilRef.current = 0;
    el.scrollTop = el.scrollHeight;
    prevScrollTopRef.current = el.scrollTop;
    prevDistanceRef.current = distanceFromBottom(el);
    setIsAtBottom(true);
    return scroller.cancel;
  }, [hasTurns, resetKey, scroller, scrollRef]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const target = contentRef?.current ?? el.firstElementChild;
    if (!target) return;

    let viewportPx = el.clientHeight;
    let contentPx = el.scrollHeight;
    let resizedAtMs = Number.NEGATIVE_INFINITY;
    const onResize = () => {
      const nowMs = performance.now();
      const sinceResizeMs = nowMs - resizedAtMs;
      resizedAtMs = nowMs;
      const viewportShrinkPx = viewportPx - el.clientHeight;
      viewportPx = el.clientHeight;
      // The anchored turn's reserve has to shrink in this frame, or the end it pins moves twice.
      if (viewportShrinkPx !== 0) flushSync(() => setViewportHeight(viewportPx));
      const growthPx = el.scrollHeight - contentPx;
      contentPx = el.scrollHeight;
      if (!pinnedRef.current && performance.now() >= suppressPinUntilRef.current) {
        pinnedRef.current = shouldRepinAfterResize({
          viewportShrinkPx,
          distanceFromBottom: distanceFromBottom(el),
          overflowPx: el.scrollHeight - el.clientHeight,
        });
      }
      if (!pinnedRef.current) {
        setIsAtBottom(distanceFromBottom(el) <= AT_BOTTOM_PX);
        return;
      }
      if (touchingRef.current || pressingRef.current) return;
      // A dock that resizes under the view, or content that animates its own growth, moves the
      // end a little each frame, and the offset takes that at once because easing it would trail.
      // A bigger step from rest is a pop and still eases. Layout may have clamped the offset
      // already, so it is set from the last frame's.
      const carriedPx = carriedScrollPx({
        viewportShrinkPx,
        growthPx,
        sinceResizeMs,
        easing: scroller.isActive(),
      });
      if (carriedPx !== 0) {
        if (scroller.isActive()) scroller.shift(carriedPx);
        else el.scrollTop = prevScrollTopRef.current + carriedPx;
        prevScrollTopRef.current = el.scrollTop;
        prevDistanceRef.current = distanceFromBottom(el);
      }
      followToBottom(el);
    };

    const observer = new ResizeObserver(onResize);
    observer.observe(target);
    observer.observe(el);
    // Reduced motion lands every height in the commit that changes it. A resize observer would
    // only correct the offset and the anchored reserve after the next frame's callbacks ran, so
    // the correction runs as that commit's DOM changes settle, before any frame sees them. The
    // whole page is watched because a dock below or a rail beside the view resizes it too.
    const settler = new MutationObserver(onResize);
    if (!prefersSmooth()) settler.observe(document.body, SETTLE_WATCH);
    return () => {
      observer.disconnect();
      settler.disconnect();
    };
  }, [contentRef, hasTurns, resetKey, scroller, scrollRef]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    let rafId: number | null = null;
    const measureAtBottom = () => {
      const nextAtBottom = scroller.isActive() || distanceFromBottom(el) <= AT_BOTTOM_PX;
      setIsAtBottom((prev) => (prev === nextAtBottom ? prev : nextAtBottom));
    };

    const readerScrolling = () =>
      touchingRef.current ||
      pressingRef.current ||
      performance.now() - readerInputAtRef.current < READER_INPUT_MS;

    const onScroll = () => {
      const scrollTop = el.scrollTop;
      const dist = distanceFromBottom(el);
      const reading = readerScrolling();
      const wasPinned = pinnedRef.current;
      pinnedRef.current = computeNextPinned({
        currentlyPinned: wasPinned,
        readerScrolling: reading,
        prevScrollTop: prevScrollTopRef.current,
        prevDistanceFromBottom: prevDistanceRef.current,
        scrollTop,
        distanceFromBottom: dist,
        nowMs: performance.now(),
        suppressPinUntilMs: suppressPinUntilRef.current,
      });
      if (wasPinned && !pinnedRef.current) scroller.cancel();

      const anchored = prevDistanceRef.current <= 1 && scrollTop > prevScrollTopRef.current + 1;
      if (pinnedRef.current && !reading && !scroller.isActive() && (dist > 1 || anchored)) {
        followToBottom(el);
        return;
      }

      prevScrollTopRef.current = scrollTop;
      prevDistanceRef.current = dist;
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        measureAtBottom();
      });
    };

    // The follow writes the offset every frame, so it yields on the reader's input rather
    // than waiting for a scroll event whose delta beats its own step.
    const onWheel = (event: WheelEvent) => {
      readerInputAtRef.current = performance.now();
      if (event.deltaY >= 0) return;
      scroller.cancel();
      pinnedRef.current = false;
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (SCROLL_KEYS.has(event.key) && !consumesKey(event.target, event.key)) {
        readerInputAtRef.current = performance.now();
      }
    };
    const onTouchStart = () => {
      touchingRef.current = true;
      scroller.cancel();
    };
    const onTouchEnd = () => {
      touchingRef.current = false;
      readerInputAtRef.current = performance.now();
    };
    // A press on the scroller's own box, not its content, is a scrollbar drag.
    const onPointerDown = (event: PointerEvent) => {
      if (event.target !== el) return;
      pressingRef.current = true;
      scroller.cancel();
    };
    const onPointerUp = () => {
      if (!pressingRef.current) return;
      pressingRef.current = false;
      readerInputAtRef.current = performance.now();
    };
    // A release outside the window never reaches it, so a buttonless move ends the press too.
    const onPointerMove = (event: PointerEvent) => {
      if (event.buttons === 0) onPointerUp();
    };

    prevScrollTopRef.current = el.scrollTop;
    prevDistanceRef.current = distanceFromBottom(el);
    measureAtBottom();
    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("wheel", onWheel, { passive: true });
    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    el.addEventListener("touchcancel", onTouchEnd, { passive: true });
    el.addEventListener("pointerdown", onPointerDown, { passive: true });
    window.addEventListener("pointerup", onPointerUp, { passive: true });
    window.addEventListener("pointercancel", onPointerUp, { passive: true });
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    window.addEventListener("keydown", onKeyDown, { passive: true });
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("wheel", onWheel);
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchEnd);
      el.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [hasTurns, resetKey, scroller, scrollRef]);

  const unpin = () => {
    scroller.cancel();
    pinnedRef.current = false;
    suppressPinUntilRef.current = performance.now() + UNPIN_SUPPRESS_MS;
  };

  const scrollToBottom = () => {
    const el = scrollRef.current;
    if (!el) return;
    pinnedRef.current = true;
    suppressPinUntilRef.current = 0;
    scroller.toBottom(el, prefersSmooth(), "reach");
  };

  return {
    isAtBottom,
    scrollToBottom,
    unpin,
    anchoredTurnId,
    anchoredTurnMinHeightPx,
    scrollHold,
  };
}
