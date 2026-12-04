import { useEffect, useLayoutEffect, useRef } from "react";
import { ACTIVE_TAB_SELECTOR } from "./WorkspaceTabParts.tsx";

const WHEEL_LINE_PX = 16;
export const TAB_LIST_FADE_PX = 24;
const REVEAL_INSET = { start: TAB_LIST_FADE_PX, end: TAB_LIST_FADE_PX + 12 } as const;

interface TabListViewport {
  readonly scrollLeft: number;
  readonly clientWidth: number;
  readonly scrollWidth: number;
}

export const tabListWheelDelta = (
  event: Pick<WheelEvent, "deltaX" | "deltaY" | "deltaMode" | "ctrlKey">,
  overflows: boolean,
): number | null => {
  if (!overflows || event.ctrlKey || event.deltaX !== 0 || event.deltaY === 0) return null;
  return event.deltaMode === 0 ? event.deltaY : event.deltaY * WHEEL_LINE_PX;
};

export const tabListNarrowed = (before: number, after: number, contentWidth: number): boolean =>
  after < before && contentWidth > after;

export const tabListEdges = ({ scrollLeft, clientWidth, scrollWidth }: TabListViewport) => ({
  start: scrollLeft > 1,
  end: scrollLeft + clientWidth < scrollWidth - 1,
});

export const revealScrollLeft = (
  view: TabListViewport,
  tab: { readonly left: number; readonly width: number },
  inset: { readonly start: number; readonly end: number } = REVEAL_INSET,
): number => {
  const showsEnd = tab.left + tab.width + inset.end - view.clientWidth;
  const showsStart = tab.left - inset.start;
  const next = Math.min(Math.max(view.scrollLeft, showsEnd), showsStart);
  return Math.min(Math.max(next, 0), Math.max(view.scrollWidth - view.clientWidth, 0));
};

const markEdges = (list: HTMLElement) => {
  const edges = tabListEdges(list);
  list.toggleAttribute("data-overflow-start", edges.start);
  list.toggleAttribute("data-overflow-end", edges.end);
};

export function useTabListScroll(list: HTMLDivElement | null, activeKey: string | null) {
  const revealedRef = useRef<Element | null>(null);

  // Only a new active tab or a narrower bar scrolls, so closing another tab never moves it back.
  const reveal = () => {
    if (list === null) return;
    const active = list.querySelector<HTMLElement>(ACTIVE_TAB_SELECTOR);
    if (active !== null && active !== revealedRef.current) {
      list.scrollLeft = revealScrollLeft(list, {
        left: active.offsetLeft,
        width: active.offsetWidth,
      });
    }
    revealedRef.current = active;
    markEdges(list);
  };

  useLayoutEffect(() => {
    reveal();
  }, [activeKey]);

  useEffect(() => {
    if (list === null) {
      revealedRef.current = null;
      return;
    }
    // React registers onWheel as passive, so preventDefault only works on a direct listener.
    const onWheel = (event: WheelEvent) => {
      const delta = tabListWheelDelta(event, list.scrollWidth > list.clientWidth);
      if (delta === null) return;
      event.preventDefault();
      list.scrollLeft += delta;
    };
    const onScroll = () => markEdges(list);
    const mutation = new MutationObserver(reveal);
    mutation.observe(list, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["aria-selected"],
    });
    let width = list.clientWidth;
    const resize = new ResizeObserver(() => {
      if (tabListNarrowed(width, list.clientWidth, list.scrollWidth)) {
        revealedRef.current = null;
        reveal();
      }
      width = list.clientWidth;
      markEdges(list);
    });
    resize.observe(list);
    list.addEventListener("wheel", onWheel, { passive: false });
    list.addEventListener("scroll", onScroll, { passive: true });
    reveal();
    return () => {
      mutation.disconnect();
      resize.disconnect();
      list.removeEventListener("wheel", onWheel);
      list.removeEventListener("scroll", onScroll);
    };
  }, [list]);
}
