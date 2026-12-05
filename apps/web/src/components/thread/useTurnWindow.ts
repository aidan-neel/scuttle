import { type RefObject, useEffect, useLayoutEffect, useState } from "react";
import { flushSync } from "react-dom";
import {
  coverTurnWindow,
  endFill,
  FILL_STEP_TURNS,
  fillTurnWindow,
  isCovering,
  isFilling,
  loadEarlierTurns,
  openTurnWindow,
  revealTurn,
  type TurnWindow,
  turnsToCover,
  turnWindowFor,
} from "./turnWindow.ts";
import type { ScrollHold } from "./useStickToBottom.ts";

const FILL_IDLE_TIMEOUT_MS = 200;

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

// Committing inside the caller's task leaves the reader no time to scroll before the correction.
const commitPrepend = (scrollHold: ScrollHold, update: () => void) => {
  scrollHold.keepPlace(() => flushSync(update));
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
}

/**
 * Mounts a thread's newest turns first so a switch paints quickly, then mounts the rest of the
 * first window in small steps after the paint. Measuring before that paint needs real heights, so
 * the first-paint turns must not use `content-visibility: auto`.
 */
export function useTurnWindow({
  threadId,
  total,
  scrollRef,
  listRef,
  scrollHold,
  revealIndex,
}: TurnWindowInput): TurnWindowView {
  const [stored, setStored] = useState(() => openTurnWindow(threadId, total));
  const current = revealTurn(turnWindowFor(stored, threadId, total), revealIndex);
  if (current !== stored) setStored(current);
  const filling = isFilling(current);
  const covering = isCovering(current);
  const { start } = current;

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
      commitPrepend(scrollHold, () => {
        setStored((prev) => coverTurnWindow(turnWindowFor(prev, threadId, total), missing));
      });
    });
    return () => {
      cancelled = true;
    };
  }, [covering, listRef, scrollHold, scrollRef, start, threadId, total]);

  useEffect(() => {
    if (!filling) return;
    return afterPaintWhenIdle(() => {
      // Turns mounted above a reader who has left the bottom would move what they are reading.
      const step = scrollHold.isPinned()
        ? (window: TurnWindow) => fillTurnWindow(window, FILL_STEP_TURNS)
        : endFill;
      commitPrepend(scrollHold, () => {
        setStored((prev) => step(turnWindowFor(prev, threadId, total)));
      });
    });
  }, [filling, scrollHold, start, threadId, total]);

  const loadEarlier = () => {
    commitPrepend(scrollHold, () => {
      setStored((prev) => loadEarlierTurns(turnWindowFor(prev, threadId, total)));
    });
  };

  return { window: current, earlierCount: filling ? 0 : start, loadEarlier };
}
