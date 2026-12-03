import { useEffect } from "react";
import { ACTIVE_TAB_SELECTOR } from "./WorkspaceTabParts.tsx";

const WHEEL_LINE_PX = 16;

export const tabListWheelDelta = (
  event: Pick<WheelEvent, "deltaX" | "deltaY" | "deltaMode" | "ctrlKey">,
  overflows: boolean,
): number | null => {
  if (!overflows || event.ctrlKey || event.deltaX !== 0 || event.deltaY === 0) return null;
  return event.deltaMode === 0 ? event.deltaY : event.deltaY * WHEEL_LINE_PX;
};

export const tabListNarrowed = (before: number, after: number, contentWidth: number): boolean =>
  after < before && contentWidth > after;

export function useTabListScroll(list: HTMLDivElement | null) {
  useEffect(() => {
    if (list === null) return;
    // React registers onWheel as passive, so preventDefault only works on a direct listener.
    const onWheel = (event: WheelEvent) => {
      const delta = tabListWheelDelta(event, list.scrollWidth > list.clientWidth);
      if (delta === null) return;
      event.preventDefault();
      list.scrollLeft += delta;
    };
    // Only a new active tab or a narrower bar scrolls, so closing another tab never moves it back.
    let revealed: Element | null = null;
    const reveal = () => {
      const active = list.querySelector(ACTIVE_TAB_SELECTOR);
      if (active === revealed) return;
      revealed = active;
      active?.scrollIntoView({ block: "nearest", inline: "nearest" });
    };
    const mutation = new MutationObserver(reveal);
    mutation.observe(list, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["aria-selected"],
    });
    let width = list.clientWidth;
    const resize = new ResizeObserver(() => {
      if (tabListNarrowed(width, list.clientWidth, list.scrollWidth)) {
        revealed = null;
        reveal();
      }
      width = list.clientWidth;
    });
    resize.observe(list);
    list.addEventListener("wheel", onWheel, { passive: false });
    reveal();
    return () => {
      mutation.disconnect();
      resize.disconnect();
      list.removeEventListener("wheel", onWheel);
    };
  }, [list]);
}
