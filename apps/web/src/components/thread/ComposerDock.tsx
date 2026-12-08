import { type ReactNode, useLayoutEffect, useRef } from "react";

export const COMPOSER_DOCK_CLEARANCE = "--composer-dock-clearance";

export const canvasFloor = (canvas: HTMLElement): number =>
  canvas.getBoundingClientRect().top + canvas.clientTop + canvas.clientHeight;

export function ComposerDock({ children }: { readonly children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const dock = ref.current;
    const canvas = dock?.closest<HTMLElement>("[data-workspace-canvas]");
    if (dock == null || canvas == null) return;

    // Everything under the canvas reads the clearance, so a write that changes nothing would
    // still restyle all of it.
    let published = "";
    const publish = () => {
      const clearance = `${canvasFloor(canvas) - dock.getBoundingClientRect().top}px`;
      if (clearance === published) return;
      published = clearance;
      canvas.style.setProperty(COMPOSER_DOCK_CLEARANCE, clearance);
    };
    const observer = new ResizeObserver(publish);
    observer.observe(dock);
    observer.observe(canvas);

    return () => {
      observer.disconnect();
      canvas.style.removeProperty(COMPOSER_DOCK_CLEARANCE);
    };
  }, []);

  return (
    <div ref={ref} className="composer-dock shrink-0 px-4 pt-0 pb-4">
      <div className="mx-auto w-full max-w-composer space-y-2">{children}</div>
    </div>
  );
}
