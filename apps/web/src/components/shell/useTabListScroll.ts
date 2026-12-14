import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ACTIVE_TAB_SELECTOR, TAB_SELECTION_ATTRIBUTES } from "./WorkspaceTabParts.tsx";

const WHEEL_LINE_PX = 16;
export const TAB_LIST_FADE_PX = 24;
export const TAB_MIN_LABEL_PX = 40;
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
 * How an edge fade cuts a tab. "whole" when less than a few letters of its label would clear the
 * fade, so it reads as a stray sliver; "lead" when the start edge cuts into it, so its icon would
 * show half faded.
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
    return right <= view.scrollLeft + fade + TAB_MIN_LABEL_PX ? "whole" : "lead";
  }

  const cutAtEnd = edges.end && right > viewEnd && tab.left < viewEnd;
  const labelShown = viewEnd - fade - (tab.left + tab.lead);
  return cutAtEnd && labelShown < TAB_MIN_LABEL_PX ? "whole" : null;
};

/**
 * Where a strip that just widened scrolls so the tab its start edge cuts into shows whole. The
 * browser clamps the offset as the strip widens, which can leave a tab's label cut under the start
 * fade. The strip stays put when no tab is cut, or when showing it would hide the active tab.
 */
export const widenedScrollLeft = (
  view: TabListViewport,
  tabs: ReadonlyArray<TabSpan>,
  active: TabSpan | null,
): number => {
  if (!tabListEdges(view).start) return view.scrollLeft;
  const cut = tabs.find(
    (tab) =>
      tab.left < view.scrollLeft && tab.left + tab.width > view.scrollLeft + TAB_LIST_FADE_PX,
  );
  if (cut === undefined) return view.scrollLeft;

  const next = Math.max(0, cut.left - REVEAL_INSET.start);
  const keepsActive =
    active === null ||
    revealScrollLeft(
      { scrollLeft: next, clientWidth: view.clientWidth, scrollWidth: view.scrollWidth },
      active,
    ) === next;
  return keepsActive ? next : view.scrollLeft;
};

const spanOf = (tab: HTMLElement): TabSpan => ({ left: tab.offsetLeft, width: tab.offsetWidth });

const leadOf = (tab: HTMLElement) => {
  const icon = tab.firstElementChild;
  return icon instanceof HTMLElement ? icon.offsetLeft + icon.offsetWidth : 0;
};

export const isLiveElapsedMutation = (record: MutationRecord): boolean => {
  if (record.type !== "characterData") return false;
  const target = record.target;
  const el = target instanceof Element ? target : target.parentElement;
  return el?.closest("[data-live-elapsed]") !== null;
};

// Reads every tab before writing any attribute, so a write never forces layout for the next read.
const markEdges = (
  list: HTMLElement,
  knownView?: TabListViewport,
  hadFadeCuts?: { current: boolean },
) => {
  const view = knownView ?? {
    scrollLeft: list.scrollLeft,
    clientWidth: list.clientWidth,
    scrollWidth: list.scrollWidth,
  };
  const edges = tabListEdges(view);

  if (list.hasAttribute("data-overflow-start") !== edges.start) {
    list.toggleAttribute("data-overflow-start", edges.start);
  }
  if (list.hasAttribute("data-overflow-end") !== edges.end) {
    list.toggleAttribute("data-overflow-end", edges.end);
  }

  if (!edges.start && !edges.end) {
    if (hadFadeCuts === undefined || hadFadeCuts.current) {
      for (const tab of list.querySelectorAll<HTMLElement>("[data-fade-cut]")) {
        tab.removeAttribute("data-fade-cut");
      }
      if (hadFadeCuts !== undefined) hadFadeCuts.current = false;
    }
    return;
  }

  const tabs = [...list.querySelectorAll<HTMLElement>('[role="tab"]')];
  const cuts = tabs.map((tab) => tabFadeCut(view, { ...spanOf(tab), lead: leadOf(tab) }));
  let anyCut = false;

  for (const [index, tab] of tabs.entries()) {
    const cut = cuts[index] ?? null;
    if (cut === null) {
      if (tab.hasAttribute("data-fade-cut")) tab.removeAttribute("data-fade-cut");
    } else {
      anyCut = true;
      if (tab.getAttribute("data-fade-cut") !== cut) {
        tab.setAttribute("data-fade-cut", cut);
      }
    }
  }
  if (hadFadeCuts !== undefined) hadFadeCuts.current = anyCut;
};

const snapWidened = (list: HTMLElement) => {
  if (!tabListEdges(list).start) return;
  const tabs = [...list.querySelectorAll<HTMLElement>('[role="tab"]')].map(spanOf);
  const active = list.querySelector<HTMLElement>(ACTIVE_TAB_SELECTOR);
  const next = widenedScrollLeft(list, tabs, active === null ? null : spanOf(active));
  if (Math.abs(next - list.scrollLeft) >= 1) list.scrollLeft = next;
};

export function useTabListScroll(list: HTMLDivElement | null, activeKey: string | null): boolean {
  const [overflowing, setOverflowing] = useState(false);
  const revealedRef = useRef<Element | null>(null);
  const revealedWidthRef = useRef(0);
  const shownRef = useRef(false);
  const measuredRef = useRef(false);
  const overflowingRef = useRef(false);
  const hadFadeCutsRef = useRef(false);
  const scheduleFollowRef = useRef<(() => void) | null>(null);

  const syncOverflow = (next: boolean) => {
    overflowingRef.current = next;
    setOverflowing((prev) => (prev === next ? prev : next));
  };

  // Reads the active tab and its span once; a reveal already has both.
  const settleWith = (
    active: HTMLElement | null,
    span: TabSpan | null,
    knownView?: TabListViewport,
  ) => {
    if (list === null) return;
    const view = knownView ?? {
      scrollLeft: list.scrollLeft,
      clientWidth: list.clientWidth,
      scrollWidth: list.scrollWidth,
    };
    const target = span === null ? null : revealScrollLeft(view, span);
    shownRef.current = target !== null && Math.abs(target - view.scrollLeft) < 1;
    syncOverflow(view.clientWidth > 0 && view.scrollWidth > view.clientWidth + 1);
    markEdges(list, view, hadFadeCutsRef);
  };
  const settle = () => {
    if (list === null) return;
    const active = list.querySelector<HTMLElement>(ACTIVE_TAB_SELECTOR);
    settleWith(active, active === null ? null : spanOf(active));
  };

  // Only a new active tab, a narrower bar, a header clamp, or a resize of the active tab while it
  // was in view scrolls; closing a tab never does.
  const reveal = () => {
    if (list === null) return;
    // A hidden strip has no geometry to scroll; the resize observer reveals it when it returns.
    const clientWidth = list.clientWidth;
    if (clientWidth === 0) return;
    measuredRef.current = true;
    const scrollWidth = list.scrollWidth;
    const scrollLeft = list.scrollLeft;
    const active = list.querySelector<HTMLElement>(ACTIVE_TAB_SELECTOR);
    if (scrollWidth <= clientWidth + 1 && scrollLeft === 0) {
      revealedRef.current = active;
      revealedWidthRef.current = 0;
      shownRef.current = active !== null;
      syncOverflow(false);
      markEdges(list, { scrollLeft: 0, clientWidth, scrollWidth }, hadFadeCutsRef);
      return;
    }
    const span = active === null ? null : spanOf(active);
    const width = span?.width ?? 0;
    const resized = shownRef.current && width !== revealedWidthRef.current;
    let nextScrollLeft = scrollLeft;
    if (span !== null && (active !== revealedRef.current || resized)) {
      const target = revealScrollLeft({ scrollLeft, clientWidth, scrollWidth }, span);
      if (Math.abs(target - scrollLeft) >= 1) {
        list.scrollLeft = target;
        nextScrollLeft = list.scrollLeft;
      }
    }
    revealedRef.current = active;
    revealedWidthRef.current = width;
    settleWith(active, span, { scrollLeft: nextScrollLeft, clientWidth, scrollWidth });
  };

  useLayoutEffect(() => {
    if (!measuredRef.current || overflowingRef.current || scheduleFollowRef.current === null) {
      reveal();
    } else {
      scheduleFollowRef.current();
    }
  }, [activeKey]);

  useEffect(() => {
    if (list === null) {
      revealedRef.current = null;
      measuredRef.current = false;
      syncOverflow(false);
      scheduleFollowRef.current = null;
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
      const nextTracked = overflowingRef.current ? revealedRef.current : null;
      if (nextTracked === tracked) return;
      if (tracked !== null) resize.unobserve(tracked);
      tracked = nextTracked;
      if (tracked !== null) resize.observe(tracked);
    };
    let width = list.clientWidth;
    let frame = 0;
    let followFrame = 0;
    const scheduleFollow = () => {
      if (followFrame !== 0 || frame !== 0) return;
      followFrame = requestAnimationFrame(() => {
        followFrame = 0;
        follow();
      });
    };
    scheduleFollowRef.current = scheduleFollow;
    // Header actions that remount within one frame widen the bar long enough for the browser to
    // clamp scrollLeft, but ResizeObserver never reports the round trip, so mutations restore it.
    const mutation = new MutationObserver((records) => {
      if (records.every(isLiveElapsedMutation)) return;
      if (!overflowingRef.current) {
        if (records.some((record) => list.contains(record.target))) scheduleFollow();
        return;
      }
      const headerChanged = records.some((record) => !list.contains(record.target));
      if (
        headerChanged &&
        shownRef.current &&
        (list.scrollWidth > list.clientWidth + 1 || list.scrollLeft > 0)
      ) {
        revealedRef.current = null;
      }
      follow();
    });
    mutation.observe(list.parentElement ?? list, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: TAB_SELECTION_ATTRIBUTES,
    });
    const adjust = () => {
      frame = 0;
      if (followFrame !== 0) {
        cancelAnimationFrame(followFrame);
        followFrame = 0;
      }
      const nextWidth = list.clientWidth;
      const widened = nextWidth > width;
      if (tabListNarrowed(width, nextWidth, list.scrollWidth)) revealedRef.current = null;
      width = nextWidth;
      follow();
      if (widened) snapWidened(list);
    };
    const resize = new ResizeObserver(() => {
      if (frame === 0) frame = requestAnimationFrame(adjust);
    });
    resize.observe(list);
    list.addEventListener("wheel", onWheel, { passive: false });
    list.addEventListener("scroll", settle, { passive: true });
    follow();
    return () => {
      scheduleFollowRef.current = null;
      cancelAnimationFrame(frame);
      cancelAnimationFrame(followFrame);
      mutation.disconnect();
      resize.disconnect();
      list.removeEventListener("wheel", onWheel);
      list.removeEventListener("scroll", settle);
    };
  }, [list]);

  return overflowing;
}
