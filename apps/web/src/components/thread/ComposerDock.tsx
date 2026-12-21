import { PrRailContext } from "./prRail.ts";
import { type ReactNode, use, useLayoutEffect, useRef } from "react";
import { useCrewRailOpen } from "@/lib/crewRail.ts";
import { createBlockResizeFilter } from "@/lib/resizeFilter.ts";

export const COMPOSER_DOCK_CLEARANCE = "--composer-dock-clearance";

export const canvasFloor = (canvas: HTMLElement): number =>
  canvas.getBoundingClientRect().top + canvas.clientTop + canvas.clientHeight;

export function ComposerDock({ children }: { readonly children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const rail = use(PrRailContext);
  const railOpen = useCrewRailOpen() || !!rail?.pr;

  useLayoutEffect(() => {
    if (!railOpen) return;
    const dock = ref.current;
    const canvas = dock?.closest<HTMLElement>("[data-workspace-canvas]");
    if (dock == null || canvas == null) return;
    const host = dock.closest<HTMLElement>("[data-crew-rail-area]") ?? canvas;

    // Scoped to the rail container so a thread mount or dock change never restyles the whole canvas.
    let published = "";
    const hasBlockResize = createBlockResizeFilter();
    const publish = (entries: ReadonlyArray<ResizeObserverEntry>) => {
      if (!hasBlockResize(entries)) return;
      const clearance = `${canvasFloor(canvas) - dock.getBoundingClientRect().top}px`;
      if (clearance === published) return;
      published = clearance;
      host.style.setProperty(COMPOSER_DOCK_CLEARANCE, clearance);
    };
    const observer = new ResizeObserver(publish);
    observer.observe(dock);
    observer.observe(canvas);

    return () => {
      observer.disconnect();
      host.style.removeProperty(COMPOSER_DOCK_CLEARANCE);
    };
  }, [railOpen]);

  return (
    <div ref={ref} className="composer-dock shrink-0 px-4 pt-0 pb-2">
      <div className="mx-auto w-full max-w-composer space-y-1.5">{children}</div>
    </div>
  );
}
