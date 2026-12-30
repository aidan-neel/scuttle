import {
  type RefObject,
  startTransition,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
import {
  coverTurnWindow,
  endFill,
  FILL_STEP_TURNS,
  FIRST_PAINT_TURNS,
  fillTurnWindow,
  INITIAL_VISIBLE_TURNS,
  isCovering,
  isCrowded,
  isFilling,
  loadEarlierTurns,
  openTurnWindow,
  REVEAL_ALL_TURNS_EVENT,
  revealTurn,
  trimTurnWindow,
  type TurnWindow,
  turnsToCover,
  turnWindowFor,
} from "./turnWindow.ts";
import { distanceFromBottom } from "./autoScroller.ts";
import type { ScrollHold } from "./useStickToBottom.ts";

const FILL_IDLE_TIMEOUT_MS = 200;
const TRIM_AFTER_MS = 60_000;
const MAX_COVERED_CACHE = 64;

const coveredTurnsByThread = new Map<string, number>();

export function rememberCoveredTurns(threadId: string, count: number): void {
  if (count <= FIRST_PAINT_TURNS) return;
  coveredTurnsByThread.delete(threadId);
  coveredTurnsByThread.set(threadId, count);
  if (coveredTurnsByThread.size > MAX_COVERED_CACHE) {
    const oldest = coveredTurnsByThread.keys().next().value;
    if (oldest !== undefined) coveredTurnsByThread.delete(oldest);
  }
}

export function openCachedTurnWindow(threadId: string, total: number): TurnWindow {
  const opened = openTurnWindow(threadId, total);
  const cached = coveredTurnsByThread.get(threadId);
  if (cached === undefined) return opened;
  const mounted = total - opened.start;
  if (cached <= mounted) return opened;
  return coverTurnWindow(opened, cached - mounted);
}

export function resetCoveredTurnsCache(): void {
  coveredTurnsByThread.clear();
}

const afterPaintWhenIdle = (run: () => void): (() => void) => {
  let cancel: () => void;
  const frame = requestAnimationFrame(() => {
    // WebKit, which the desktop app runs in, has no requestIdleCallback.
    if (typeof window.requestIdleCallback === "function") {
      const idle = window.requestIdleCallback(run, { timeout: FILL_IDLE_TIMEOUT_MS });
      cancel = () => window.cancelIdleCallback(idle);
    } else {
      const timer = window.setTimeout(run, 0);
      cancel = () => window.clearTimeout(timer);
    }
  });
  cancel = () => cancelAnimationFrame(frame);
  return () => cancel();
};

/** Whether the reader rests at the end with nothing selected or focused in the oldest turns. */
const canTrim = (scroller: HTMLElement, list: HTMLElement, scrollHold: ScrollHold): boolean => {
  if (!scrollHold.isPinned() || distanceFromBottom(scroller) > 1) return false;
  const selection = window.getSelection();
  if (selection !== null && selection.rangeCount > 0 && !selection.isCollapsed) {
    if (selection.getRangeAt(0).intersectsNode(list)) return false;
  }
  const focused = document.activeElement?.closest("article[data-turn-id]") ?? null;
  if (focused === null || !list.contains(focused)) return true;
  const newest = [...list.querySelectorAll("article[data-turn-id]")].slice(-INITIAL_VISIBLE_TURNS);
  return newest.includes(focused);
};

interface TurnWindowInput {
  readonly threadId: string;
  readonly total: number;
  readonly scrollRef: RefObject<HTMLElement | null>;
  readonly listRef: RefObject<HTMLElement | null>;
  readonly scrollHold: ScrollHold;
  /** A turn that must be mounted, or -1. */
  readonly revealIndex: number;
}

interface TurnWindowView {
  readonly window: TurnWindow;
  /** Turns the reader can still ask for. Zero while the first window is filling. */
  readonly earlierCount: number;
  readonly loadEarlier: () => void;
  /** Set while a change that mounts content above the reader waits for `PlaceKeeper`. */
  readonly held: RefObject<boolean>;
}

/**
 * Mounts a thread's newest turns first so a switch paints quickly, then mounts the rest of the
 * first window in small steps after the paint. Each step renders in a transition, so input and the
 * next switch interrupt it. Measuring before that paint needs real heights, so the first-paint
 * turns must not use `content-visibility: auto`.
 */
export function useTurnWindow({
  threadId,
  total,
  scrollRef,
  listRef,
  scrollHold,
  revealIndex,
}: TurnWindowInput): TurnWindowView {
  const [stored, setStored] = useState(() => openCachedTurnWindow(threadId, total));
  const held = useRef(false);
  const baseWindow =
    stored.threadId !== threadId
      ? openCachedTurnWindow(threadId, total)
      : turnWindowFor(stored, threadId, total);
  const current = revealTurn(baseWindow, revealIndex);
  if (current !== stored) setStored(current);
  const filling = isFilling(current);
  const covering = isCovering(current);
  const crowded = isCrowded(current, total);
  const { start } = current;

  // A step that lands after a switch belongs to the thread that scheduled it.
  const update = (step: (window: TurnWindow) => TurnWindow) => {
    held.current = true;
    setStored((prev) =>
      prev.threadId === threadId ? step(turnWindowFor(prev, threadId, total)) : prev,
    );
  };

  useLayoutEffect(() => {
    if (!covering) return;
    let cancelled = false;
    // The scroller is an ancestor, so on mount its ref is attached only after this effect has run.
    queueMicrotask(() => {
      const scroller = scrollRef.current;
      const list = listRef.current;
      if (cancelled || !scroller || !list) return;
      const missing = turnsToCover(total - start, list.offsetHeight, scroller.clientHeight);
      if (missing === 0) return;
      // The covering turns have to land before the first paint.
      flushSync(() =>
        update((window) => {
          const next = coverTurnWindow(window, missing);
          rememberCoveredTurns(threadId, total - next.start);
          return next;
        }),
      );
    });
    return () => {
      cancelled = true;
    };
  }, [covering, listRef, scrollRef, start, threadId, total]);

  useEffect(() => {
    if (!filling) return;
    return afterPaintWhenIdle(() => {
      // Turns mounted above a reader who has left the bottom would move what they are reading.
      const step = scrollHold.isPinned()
        ? (window: TurnWindow) => fillTurnWindow(window, FILL_STEP_TURNS)
        : endFill;
      startTransition(() => update(step));
    });
  }, [filling, scrollHold, start, threadId, total]);

  // A thread left open keeps every turn that arrives or was scrolled to, so one read at its end
  // gives the oldest back.
  useEffect(() => {
    if (!crowded) return;
    let timer = 0;
    const trimLater = () => {
      timer = window.setTimeout(() => {
        const scroller = scrollRef.current;
        const list = listRef.current;
        if (scroller !== null && list !== null && canTrim(scroller, list, scrollHold))
          update((window) => trimTurnWindow(window, total, revealIndex));
        trimLater();
      }, TRIM_AFTER_MS);
    };
    trimLater();
    return () => window.clearTimeout(timer);
  }, [crowded, listRef, revealIndex, scrollHold, scrollRef, threadId, total]);

  // Select all has to reach the earliest turns too, and the selection is built right after this.
  useEffect(() => {
    const scroller = scrollRef.current;
    if (scroller === null) return;
    const revealAll = () => flushSync(() => update((window) => revealTurn(window, 0)));
    scroller.addEventListener(REVEAL_ALL_TURNS_EVENT, revealAll);

    return () => scroller.removeEventListener(REVEAL_ALL_TURNS_EVENT, revealAll);
  }, [scrollRef, threadId, total]);

  // The caller moves focus once the batch is in the DOM, so it commits before this returns.
  const loadEarlier = () => flushSync(() => update(loadEarlierTurns));

  return { window: current, earlierCount: filling ? 0 : start, loadEarlier, held };
}
