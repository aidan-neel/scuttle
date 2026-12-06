import { useEffect, useLayoutEffect, useRef } from "react";
import { ACTIVE_TAB_SELECTOR, TAB_SELECTION_ATTRIBUTES } from "./WorkspaceTabParts.tsx";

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

interface TabSpan {
  readonly left: number;
  readonly width: number;
}

export const revealScrollLeft = (
  view: TabListViewport,
  tab: TabSpan,
  inset: { readonly start: number; readonly end: number } = REVEAL_INSET,
): number => {
  const showsEnd = tab.left + tab.width + inset.end - view.clientWidth;
  const showsStart = tab.left - inset.start;
  const next = Math.min(Math.max(view.scrollLeft, showsEnd), showsStart);
  return Math.min(Math.max(next, 0), Math.max(view.scrollWidth - view.clientWidth, 0));
};

interface FadedTab extends TabSpan {
  /** Where the tab's leading icon ends, from the tab's left edge. */
  readonly lead: number;
}

export type FadeCut = "whole" | "lead" | null;

/**
 * How an edge fade cuts a tab. "whole" when no more than its leading icon would show, so it reads
 * as a stray sliver; "lead" when the start edge cuts into it, so its icon would show half faded.
 */
export const tabFadeCut = (
  view: TabListViewport,
  tab: FadedTab,
  fade = TAB_LIST_FADE_PX,
): FadeCut => {
  const edges = tabListEdges(view);
  const right = tab.left + tab.width;
  const viewEnd = view.scrollLeft + view.clientWidth;
  if (edges.start && tab.left < view.scrollLeft && right > view.scrollLeft) {
    return right <= view.scrollLeft + fade ? "whole" : "lead";
  }

  const cutAtEnd = edges.end && right > viewEnd && tab.left < viewEnd;
  return cutAtEnd && tab.left + tab.lead > viewEnd - fade ? "whole" : null;
};

const leadOf = (tab: HTMLElement) => {
  const icon = tab.firstElementChild;
  return icon instanceof HTMLElement ? icon.offsetLeft + icon.offsetWidth : 0;
};

const markEdges = (list: HTMLElement) => {
  const edges = tabListEdges(list);
  list.toggleAttribute("data-overflow-start", edges.start);
  list.toggleAttribute("data-overflow-end", edges.end);

  for (const tab of list.querySelectorAll<HTMLElement>('[role="tab"]')) {
    const cut = tabFadeCut(list, {
      left: tab.offsetLeft,
      width: tab.offsetWidth,
      lead: leadOf(tab),
    });
    if (cut === null) tab.removeAttribute("data-fade-cut");
    else tab.setAttribute("data-fade-cut", cut);
  }
};

const revealTabScrollLeft = (list: HTMLElement, tab: HTMLElement) =>
  revealScrollLeft(list, { left: tab.offsetLeft, width: tab.offsetWidth });

export function useTabListScroll(list: HTMLDivElement | null, activeKey: string | null) {
  const revealedRef = useRef<Element | null>(null);
  const revealedWidthRef = useRef(0);
  const shownRef = useRef(false);

  const settle = () => {
    if (list === null) return;
    const active = list.querySelector<HTMLElement>(ACTIVE_TAB_SELECTOR);
    shownRef.current =
      active !== null && Math.abs(revealTabScrollLeft(list, active) - list.scrollLeft) < 1;
    markEdges(list);
  };

  // Only a new active tab, a narrower bar, a header clamp, or a resize of the active tab while it
  // was in view scrolls; closing a tab never does.
  const reveal = () => {
    if (list === null) return;
    const active = list.querySelector<HTMLElement>(ACTIVE_TAB_SELECTOR);
    const width = active?.offsetWidth ?? 0;
    const resized = shownRef.current && width !== revealedWidthRef.current;
    if (active !== null && (active !== revealedRef.current || resized)) {
      list.scrollLeft = revealTabScrollLeft(list, active);
    }
    revealedRef.current = active;
    revealedWidthRef.current = width;
    settle();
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
    let tracked: Element | null = null;
    const follow = () => {
      reveal();
      if (revealedRef.current === tracked) return;
      if (tracked !== null) resize.unobserve(tracked);
      tracked = revealedRef.current;
      if (tracked !== null) resize.observe(tracked);
    };
    // Header actions that remount within one frame widen the bar long enough for the browser to
    // clamp scrollLeft, but ResizeObserver never reports the round trip, so mutations restore it.
    const mutation = new MutationObserver((records) => {
      const headerChanged = records.some((record) => !list.contains(record.target));
      if (headerChanged && shownRef.current) revealedRef.current = null;
      follow();
    });
    mutation.observe(list.parentElement ?? list, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: TAB_SELECTION_ATTRIBUTES,
    });
    let width = list.clientWidth;
    const resize = new ResizeObserver(() => {
      if (tabListNarrowed(width, list.clientWidth, list.scrollWidth)) revealedRef.current = null;
      width = list.clientWidth;
      follow();
    });
    resize.observe(list);
    list.addEventListener("wheel", onWheel, { passive: false });
    list.addEventListener("scroll", settle, { passive: true });
    follow();
    return () => {
      mutation.disconnect();
      resize.disconnect();
      list.removeEventListener("wheel", onWheel);
      list.removeEventListener("scroll", settle);
    };
  }, [list]);
}
