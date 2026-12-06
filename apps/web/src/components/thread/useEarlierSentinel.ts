import { type RefObject, useEffect, useLayoutEffect, useRef } from "react";

const SCROLL_KEYS: ReadonlySet<string> = new Set([
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
]);

const MODIFIER_KEYS: ReadonlySet<string> = new Set(["Shift", "Control", "Alt", "Meta"]);

interface Guard {
  tabbed: boolean;
  armed: boolean;
  held: boolean;
}

/**
 * Calls `onReach` when the sentinel scrolls into range, except when keyboard focus put it there.
 * Tabbing onto the button scrolls it into view; that intersection is held back until the reader
 * scrolls, so a Tab never loads a batch under the focus ring.
 */
export function useEarlierSentinel({
  scrollRef,
  sentinelRef,
  earlierCount,
  onReach,
}: {
  readonly scrollRef: RefObject<HTMLElement | null>;
  readonly sentinelRef: RefObject<HTMLElement | null>;
  readonly earlierCount: number;
  readonly onReach: () => void;
}) {
  const reachRef = useRef(onReach);
  const guardRef = useRef<Guard>({ tabbed: false, armed: false, held: false });

  useLayoutEffect(() => {
    reachRef.current = onReach;
  });

  useEffect(() => {
    if (earlierCount <= 0) return;
    const root = scrollRef.current;
    const sentinel = sentinelRef.current;
    if (!root || !sentinel) return;
    const guard = guardRef.current;

    const releaseHeld = () => {
      guard.tabbed = false;
      guard.armed = false;
      if (!guard.held) return;
      guard.held = false;
      reachRef.current();
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (MODIFIER_KEYS.has(event.key)) return;
      if (event.key === "Tab") {
        guard.tabbed = true;
        setTimeout(() => {
          guard.tabbed = false;
        });
        return;
      }
      if (SCROLL_KEYS.has(event.key)) releaseHeld();
      else guard.tabbed = false;
    };

    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) {
          guard.held = false;
          return;
        }
        if (guard.armed) {
          guard.held = true;
          return;
        }
        reachRef.current();
      },
      { root, rootMargin: "400px 0px 0px 0px" },
    );

    observer.observe(sentinel);
    document.addEventListener("keydown", onKeyDown, true);
    root.addEventListener("wheel", releaseHeld, { passive: true });
    root.addEventListener("touchmove", releaseHeld, { passive: true });

    return () => {
      observer.disconnect();
      document.removeEventListener("keydown", onKeyDown, true);
      root.removeEventListener("wheel", releaseHeld);
      root.removeEventListener("touchmove", releaseHeld);
    };
  }, [scrollRef, sentinelRef, earlierCount]);

  return {
    onFocus: () => {
      guardRef.current.armed = guardRef.current.tabbed;
    },
    onBlur: () => {
      guardRef.current.armed = false;
    },
  };
}
