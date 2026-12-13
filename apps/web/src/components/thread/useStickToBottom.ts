import type { ThreadTurn } from "@scuttle/contracts";
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from "react";
import { prefersSmooth } from "@/lib/motion.ts";
import { createBlockResizeFilter } from "@/lib/resizeFilter.ts";
import {
  AT_BOTTOM_PX,
  CLAMP_BAND_PX,
  carriedScrollPx,
  distanceFromBottom,
  isPacedGrowth,
  makeAutoScroller,
} from "./autoScroller.ts";
import {
  canAnchorTurn,
  classifyTurnChange,
  computeAnchoredTurnMinHeight,
  computeNextPinned,
  consumesKey,
  makeScrollMark,
  SCROLL_KEYS,
  shouldRepinAfterResize,
  type TurnTrack,
  UNPIN_SUPPRESS_MS,
} from "./pinRules.ts";
import { SETTLE_END } from "./crew/readerHold.ts";
import { bottomPaddingOf, makeEndRoom, markAnchorReserve } from "./endRoom.ts";

export const OPEN_SETTLE_MS = 600;
const READER_INPUT_MS = 300;
const SETTLE_WATCH = { subtree: true, childList: true, attributeFilter: ["style", "class"] };
const ROUNDING_PX = 0.5;
const keepNothing = () => {};

/**
 * For a list that mounts content above the reader. WebKit has no CSS scroll anchoring, so the
 * scroll offset has to follow the added height by hand.
 */
export interface ScrollHold {
  /** A resize above the reader is only corrected later while the view follows the bottom. */
  readonly isPinned: () => boolean;
  /**
   * Notes the reader's place before content mounts above them. The returned function, called once
   * that content is in the DOM, keeps the reader on the same content.
   */
  readonly holdPlace: () => () => void;
  /**
   * Content at the end calls this as it starts to leave and the result once it is gone. While a
   * view that follows the end holds, the height that content gives back stays as blank room under
   * the transcript, so the text in view holds still instead of sliding down as the offset clamps.
   */
  readonly holdEnd: () => () => void;
  /** How far a follow that is still easing will still move the content: blank room under it doesn't count. */
  readonly travelLeft: () => number;
  /**
   * A ref for the anchored turn's box, `extraPx` taller than the view's reserve. The view writes
   * its `min-height` straight to the box as it resizes, so a resize never renders.
   */
  readonly anchorReserve: (extraPx: number) => ReserveRef;
  /** The same for a reserve box that reaches past the content's flow instead of sizing a turn. */
  readonly overflowReserve: ReserveRef;
}

type ReserveRef = (el: HTMLElement | null) => (() => void) | undefined;

interface StickToBottom {
  readonly isAtBottom: boolean;
  readonly scrollToBottom: () => void;
  readonly unpin: () => void;
  readonly anchoredTurnId: string | null;
  readonly scrollHold: ScrollHold;
  /**
   * A height engine calls this right after it paints a step, in the same frame, so a view at the
   * end carries the step before anything draws instead of easing after a resize observer.
   */
  readonly layoutStepped: () => void;
}

const contentOf = (
  scrollRef: RefObject<HTMLDivElement | null>,
  contentRef: RefObject<HTMLDivElement | null> | undefined,
) => {
  const content = contentRef?.current ?? scrollRef.current?.firstElementChild;
  return content instanceof HTMLElement ? content : null;
};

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
  const [mark] = useState(makeScrollMark);
  const suppressPinUntilRef = useRef(0);
  const easeFromMsRef = useRef(0);
  const viewportPxRef = useRef<number | null>(null);
  const prevTrackRef = useRef<TurnTrack>({ key: resetKey, lastTurnId, count: turns.length });
  const settleRef = useRef<((paced: boolean, reaching?: boolean) => void) | null>(null);
  const [room] = useState(makeEndRoom);
  const hasTurns = turns.length > 0;
  const [layoutStepped] = useState(() => () => settleRef.current?.(true));

  const [scroller] = useState(() =>
    makeAutoScroller((el) => {
      mark.record(el);
      setIsAtBottom(mark.distance() <= AT_BOTTOM_PX);
    }),
  );

  // Content that settles right after a conversation opens lands instead of scrolling into view.
  const followSmoothly = () => prefersSmooth() && performance.now() >= easeFromMsRef.current;

  // Scroll anchoring may already have moved the view down. It stays there: the follow only ever
  // moves on toward the end, never back up to ease down again.
  const followToBottom = (el: HTMLDivElement) => scroller.toBottom(el, followSmoothly());

  const [reserves] = useState(() => new Map<HTMLElement, number>());
  const writeReserve = (box: HTMLElement, viewportPx: number, extraPx: number) => {
    const minHeight = `${computeAnchoredTurnMinHeight(viewportPx) + extraPx}px`;
    if (box.style.minHeight !== minHeight) box.style.minHeight = minHeight;
  };
  const resizeReserves = (viewportPx: number) => {
    for (const [box, extraPx] of reserves) writeReserve(box, viewportPx, extraPx);
  };
  const reserveRef =
    (overflows: boolean, extraPx: number): ReserveRef =>
    (box) => {
      if (box === null) return undefined;
      reserves.set(box, extraPx);
      const viewportPx = viewportPxRef.current ?? scrollRef.current?.clientHeight ?? 0;
      viewportPxRef.current = viewportPx;
      writeReserve(box, viewportPx, extraPx);
      const unmark = overflows ? markAnchorReserve(box) : undefined;
      return () => {
        reserves.delete(box);
        box.style.minHeight = "";
        unmark?.();
      };
    };
  const [anchorReserves] = useState(() => new Map<number, ReserveRef>());
  const anchorReserve = (extraPx: number) => {
    const known = anchorReserves.get(extraPx);
    if (known !== undefined) return known;
    const ref = reserveRef(false, extraPx);
    anchorReserves.set(extraPx, ref);
    return ref;
  };

  const holdEnd = () => {
    const el = scrollRef.current;
    const content = contentOf(scrollRef, contentRef);
    if (!pinnedRef.current || el === null || content === null) return keepNothing;
    return el.scrollHeight > el.clientHeight ? room.hold(content, el) : keepNothing;
  };

  // Measured from the content's own end, so giving room back never moves that end on screen.
  const relaxRoom = (el: HTMLDivElement) => {
    const content = contentOf(scrollRef, contentRef);
    if (content === null) return false;
    return room.relax(content, el.getBoundingClientRect().bottom - bottomPaddingOf(el));
  };

  const [scrollHold] = useState<ScrollHold>(() => ({
    isPinned: () => pinnedRef.current,
    holdPlace: () => {
      const el = scrollRef.current;
      if (!el) return keepNothing;
      const before = { height: el.scrollHeight, top: el.scrollTop };
      return () => {
        const delta = el.scrollHeight - before.height;
        if (delta > 0) el.scrollTop = before.top + delta;
        // Without this the correction reads as the reader scrolling down, which pins them again.
        mark.record(el);
      };
    },
    holdEnd,
    travelLeft: () => {
      const el = scrollRef.current;
      if (el === null || !scroller.isActive()) return 0;
      return Math.max(0, distanceFromBottom(el) - room.heldPx());
    },
    anchorReserve,
    overflowReserve: reserveRef(true, 0),
  }));

  const anchoredTurnId =
    anchor.key === resetKey ? anchor.turnId : lastTurnRunning ? lastTurnId : null;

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
  }, [anchoredTurnId, lastTurnAnchorable, lastTurnId, scroller, scrollRef]);

  useLayoutEffect(() => {
    easeFromMsRef.current = performance.now() + OPEN_SETTLE_MS;
    const el = scrollRef.current;
    if (!el) return;
    pinnedRef.current = true;
    pendingScrollRef.current = false;
    scroller.cancel();
    suppressPinUntilRef.current = 0;
    room.clear(contentOf(scrollRef, contentRef));
    el.scrollTop = el.scrollHeight;
    mark.set(el.scrollTop, 0);
    setIsAtBottom((prev) => (prev ? prev : true));
    return scroller.cancel;
  }, [contentRef, hasTurns, mark, resetKey, room, scroller, scrollRef]);

  useEffect(() => {
    const el = scrollRef.current;
    const content = contentOf(scrollRef, contentRef);
    if (!el || !content) return;

    const startPx = el.clientHeight;
    viewportPxRef.current = startPx;
    resizeReserves(startPx);
    let contentPx = el.scrollHeight;
    let resizedAtMs = Number.NEGATIVE_INFINITY;
    const settle = (paced: boolean, reaching = false) => {
      const nowMs = performance.now();
      const sinceResizeMs = nowMs - resizedAtMs;
      resizedAtMs = nowMs;
      const viewportPx = el.clientHeight;
      const resizedPx = (viewportPxRef.current ?? viewportPx) - viewportPx;
      viewportPxRef.current = viewportPx;
      // The room is what the view stands on, so it resizes with the view before any layout reads it.
      const roomGrowthPx = room.resize(content, resizedPx, reaching);
      // The anchored turn's reserve has to shrink in this frame, or the end it pins moves twice.
      if (resizedPx !== 0) resizeReserves(viewportPx);
      const viewportShrinkPx = resizedPx + roomGrowthPx;
      room.fill(content);
      const growthPx = el.scrollHeight - contentPx - roomGrowthPx;
      contentPx = el.scrollHeight;
      if (!pinnedRef.current && performance.now() >= suppressPinUntilRef.current) {
        pinnedRef.current = shouldRepinAfterResize({
          viewportShrinkPx: resizedPx,
          distanceFromBottom: distanceFromBottom(el),
          overflowPx: el.scrollHeight - el.clientHeight,
        });
      }
      if (!pinnedRef.current) {
        const nextAtBottom = distanceFromBottom(el) <= AT_BOTTOM_PX;
        setIsAtBottom((prev) => (prev === nextAtBottom ? prev : nextAtBottom));
        return;
      }
      if (touchingRef.current || pressingRef.current) return;
      // A dock that resizes under the view, or content that animates its own growth, moves the
      // end a little each frame, and the offset takes that at once because easing it would trail.
      // A bigger step from rest is a pop and still eases, unless a height engine reported it as
      // one step of its own paced move. Layout may have clamped the offset already, so it is set
      // from the last frame's.
      // While an ease is already in flight, only shift forward for a growing dock so new content
      // feeds smoothly into the running spring and a shrinking composer never pulls scrollTop back.
      const carriedPx = scroller.isActive()
        ? Math.max(
            0,
            viewportShrinkPx +
              (growthPx < 0 ? Math.min(0, Math.max(growthPx, -viewportShrinkPx)) : 0),
          )
        : paced && isPacedGrowth(growthPx)
          ? viewportShrinkPx + growthPx
          : carriedScrollPx({
              viewportShrinkPx,
              growthPx,
              sinceResizeMs,
              easing: false,
            });
      if (carriedPx !== 0 || roomGrowthPx !== 0) {
        const carriedTop = mark.top() + carriedPx;
        // Anchoring may have moved the view further down already; a carry never pulls it back up.
        if (scroller.isActive()) scroller.shift(carriedPx);
        else el.scrollTop = carriedPx >= 0 ? Math.max(el.scrollTop, carriedTop) : carriedTop;
        mark.record(el);
      }
      if (
        carriedPx === 0 &&
        roomGrowthPx === 0 &&
        mark.distance() <= 1 &&
        el.scrollTop < mark.top() - 1
      ) {
        el.scrollTop = mark.top();
        mark.record(el);
      }
      if (!reaching) followToBottom(el);
    };
    const hasBlockResize = createBlockResizeFilter();
    const onResize = (entries: ReadonlyArray<ResizeObserverEntry>) => {
      if (hasBlockResize(entries)) settle(false);
    };
    const settleNow = () => settle(false);
    el.addEventListener(SETTLE_END, settleNow);
    settleRef.current = settle;

    const observer = new ResizeObserver(onResize);
    observer.observe(content);
    observer.observe(el);
    // Reduced motion lands every height in the commit that changes it, so transcript mutations
    // settle in the next frame's callbacks, before that commit paints: once per frame, since each
    // settle reads layout. The resize observer already reports every composer dock resize.
    let settleFrame: number | null = null;
    const settleNextFrame = () => {
      if (settleFrame !== null) return;
      settleFrame = requestAnimationFrame(() => {
        settleFrame = null;
        settle(false);
      });
    };
    const settler = new MutationObserver(settleNextFrame);
    if (!prefersSmooth()) settler.observe(el, SETTLE_WATCH);
    return () => {
      settleRef.current = null;
      el.removeEventListener(SETTLE_END, settleNow);
      observer.disconnect();
      settler.disconnect();
      if (settleFrame !== null) cancelAnimationFrame(settleFrame);
    };
  }, [contentRef, hasTurns, mark, resetKey, room, scroller, scrollRef]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const showAtBottom = (distPx: number) => {
      const nextAtBottom = scroller.isActive() || distPx <= AT_BOTTOM_PX;
      setIsAtBottom((prev) => (prev === nextAtBottom ? prev : nextAtBottom));
    };

    const readerScrolling = () =>
      touchingRef.current ||
      pressingRef.current ||
      performance.now() - readerInputAtRef.current < READER_INPUT_MS;

    const onScroll = () => {
      const scrollTop = el.scrollTop;
      const dist = Math.max(0, el.scrollHeight - scrollTop - el.clientHeight);
      const reading = readerScrolling();
      const wasPinned = pinnedRef.current;
      pinnedRef.current = computeNextPinned({
        currentlyPinned: wasPinned,
        readerScrolling: reading,
        prevScrollTop: mark.top(),
        prevDistanceFromBottom: mark.distance(),
        scrollTop,
        distanceFromBottom: dist,
        nowMs: performance.now(),
        suppressPinUntilMs: suppressPinUntilRef.current,
      });
      if (wasPinned && !pinnedRef.current) scroller.cancel();

      // A follow easing toward content that grew keeps the room; the reader leaving gives it back.
      const leaving = reading || !pinnedRef.current;
      const restDist =
        leaving && dist > ROUNDING_PX && relaxRoom(el) ? distanceFromBottom(el) : dist;
      const anchored = mark.distance() <= 1 && scrollTop > mark.top() + 1;
      const clamped = mark.distance() <= 1 && scrollTop < mark.top() - 1;
      // A box at fractional zoom may rest a pixel or two short of its end, which is the end.
      const awayPx = restDist > CLAMP_BAND_PX;
      if (pinnedRef.current && !reading && !scroller.isActive() && (awayPx || anchored)) {
        if (clamped) scroller.toBottom(el, false);
        else followToBottom(el);
        return;
      }

      mark.set(scrollTop, restDist);
      showAtBottom(restDist);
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

    mark.record(el);
    showAtBottom(mark.distance());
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
  }, [contentRef, hasTurns, mark, resetKey, room, scroller, scrollRef]);

  const unpin = () => {
    scroller.cancel();
    pinnedRef.current = false;
    pendingScrollRef.current = false;
    suppressPinUntilRef.current = performance.now() + UNPIN_SUPPRESS_MS;
  };

  const scrollToBottom = () => {
    const el = scrollRef.current;
    if (!el) return;
    pinnedRef.current = true;
    suppressPinUntilRef.current = 0;
    // A send clears the composer before this runs. The view that grew would pull the offset up
    // until the new turn arrives, so room under the content holds it where it was.
    settleRef.current?.(false, true);
    relaxRoom(el);
    scroller.toBottom(el, prefersSmooth(), "reach");
  };

  return {
    isAtBottom,
    scrollToBottom,
    unpin,
    anchoredTurnId,
    scrollHold,
    layoutStepped,
  };
}
