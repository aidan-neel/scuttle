import { type RefObject, useEffect, useLayoutEffect, useState } from "react";
import { isEditableElement } from "@/lib/globalShortcuts.ts";
import { measurePanelLayout, nextPanelLayout, type PanelLayout } from "./panelLayout.ts";

const isTyping = (area: HTMLElement, pane: HTMLElement | null): boolean => {
  const active = document.activeElement;
  if (!isEditableElement(active) || !area.contains(active)) return false;
  return pane?.contains(active) === true || window.matchMedia("(pointer: coarse)").matches;
};

export function usePanelLayout(
  areaRef: RefObject<HTMLElement | null>,
  paneRef: RefObject<HTMLElement | null>,
): PanelLayout {
  const [layout, setLayout] = useState<PanelLayout>("beside");
  const [measured, setMeasured] = useState<PanelLayout>("beside");

  useLayoutEffect(() => {
    const area = areaRef.current;
    if (area === null) return;
    const update = () => {
      const next = measurePanelLayout({
        width: area.clientWidth,
        height: area.clientHeight,
        remPx: Number.parseFloat(getComputedStyle(document.documentElement).fontSize),
      });
      setMeasured(next);
      setLayout((current) => nextPanelLayout(current, next, isTyping(area, paneRef.current)));
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(area);
    return () => observer.disconnect();
  }, [areaRef, paneRef]);

  const held = layout !== measured;
  useEffect(() => {
    if (!held) return;
    const release = () => {
      const area = areaRef.current;
      if (area !== null && !isTyping(area, paneRef.current)) setLayout(measured);
    };
    // Not on blur: a press on a button would move it away before its click arrives.
    window.addEventListener("click", release);
    window.addEventListener("keyup", release);
    return () => {
      window.removeEventListener("click", release);
      window.removeEventListener("keyup", release);
    };
  }, [held, measured, areaRef, paneRef]);

  return layout;
}
