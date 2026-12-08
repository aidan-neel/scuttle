import { createContext, type RefObject, use, useEffect, useState } from "react";

/** The scroller that "near the viewport" measures against. Without one it is the window. */
export const ViewportRootContext = createContext<RefObject<HTMLElement | null> | null>(null);

const NEAR_MARGIN = "100% 0px";

interface RootWatch {
  readonly observer: IntersectionObserver;
  readonly watchers: Map<Element, () => void>;
}

const watches = new Map<Element | null, RootWatch>();

const watchRoot = (root: Element | null): RootWatch => {
  const existing = watches.get(root);
  if (existing !== undefined) return existing;

  const watchers = new Map<Element, () => void>();
  const observer = new IntersectionObserver(
    (records) => {
      for (const record of records) {
        if (record.isIntersecting) watchers.get(record.target)?.();
      }
    },
    { root, rootMargin: NEAR_MARGIN },
  );
  const watch = { observer, watchers };
  watches.set(root, watch);
  return watch;
};

const watchNear = (root: Element | null, target: Element, onNear: () => void) => {
  const watch = watchRoot(root);
  watch.watchers.set(target, onNear);
  watch.observer.observe(target);

  return () => {
    watch.watchers.delete(target);
    watch.observer.unobserve(target);
    if (watch.watchers.size > 0) return;

    watch.observer.disconnect();
    watches.delete(root);
  };
};

/**
 * Whether the element has come within one scroller height of view. It latches, so work started
 * for a near element is kept when it scrolls away. Every element on one root shares one observer.
 */
export function useNearViewport(target: RefObject<Element | null>, enabled: boolean): boolean {
  const rootRef = use(ViewportRootContext);
  const [near, setNear] = useState(false);

  useEffect(() => {
    const element = target.current;
    if (!enabled || near || element === null) return;
    if (typeof IntersectionObserver !== "function") {
      setNear(true);
      return;
    }

    const root = rootRef?.current ?? null;
    const effectiveRoot = root !== null && root.contains(element) ? root : null;
    return watchNear(effectiveRoot, element, () => setNear(true));
  }, [enabled, near, target, rootRef]);

  return near;
}
