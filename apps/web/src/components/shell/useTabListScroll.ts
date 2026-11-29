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
    // Only a change of active tab scrolls, so closing another tab never moves the bar back.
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
    list.addEventListener("wheel", onWheel, { passive: false });
    reveal();
    return () => {
      mutation.disconnect();
      list.removeEventListener("wheel", onWheel);
    };
  }, [list]);
}
