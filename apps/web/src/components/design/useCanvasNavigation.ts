import { type Dispatch, type RefObject, type SetStateAction, useEffect, useState } from "react";
import {
  panBy,
  type Size,
  stepZoom,
  type Viewport,
  wheelZoomFactor,
  zoomAroundPoint,
} from "./designCanvasModel.ts";

export const isEditableTarget = (target: EventTarget | null): boolean =>
  target instanceof HTMLElement &&
  (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));

export const isInsideCanvas = (event: {
  readonly currentTarget: EventTarget;
  readonly target: EventTarget;
}): boolean =>
  event.currentTarget instanceof Node &&
  event.target instanceof Node &&
  event.currentTarget.contains(event.target);

export function useCanvasNavigation(
  canvasRef: RefObject<HTMLDivElement | null>,
  onViewportChange: Dispatch<SetStateAction<Viewport>>,
  onResize: (size: Size) => void,
) {
  const [spaceHeld, setSpaceHeld] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) onResize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(canvas);
    return () => observer.disconnect();
  }, [canvasRef, onResize]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas === null) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      if (event.ctrlKey || event.metaKey) {
        const rect = canvas.getBoundingClientRect();
        const point = { x: event.clientX - rect.left, y: event.clientY - rect.top };
        const factor = wheelZoomFactor(event.deltaY, event.deltaMode);
        onViewportChange((v) => zoomAroundPoint(v, v.zoom * factor, point));
        return;
      }
      const horizontal = event.shiftKey && event.deltaX === 0;
      const dx = horizontal ? event.deltaY : event.deltaX;
      const dy = horizontal ? 0 : event.deltaY;
      onViewportChange((v) => panBy(v, -dx, -dy));
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, [canvasRef, onViewportChange]);

  useEffect(() => {
    if (!spaceHeld) return;
    const release = (event: KeyboardEvent | FocusEvent) => {
      if (event instanceof KeyboardEvent && event.code !== "Space") return;
      setSpaceHeld(false);
    };
    window.addEventListener("keyup", release);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("keyup", release);
      window.removeEventListener("blur", release);
    };
  }, [spaceHeld]);

  const zoomAtCenter = (next: (zoom: number) => number) => {
    const rect = canvasRef.current?.getBoundingClientRect();
    const center = { x: (rect?.width ?? 0) / 2, y: (rect?.height ?? 0) / 2 };
    onViewportChange((v) => zoomAroundPoint(v, next(v.zoom), center));
  };

  return {
    spaceHeld,
    holdSpace: () => setSpaceHeld(true),
    zoomIn: () => zoomAtCenter((zoom) => stepZoom(zoom, "in")),
    zoomOut: () => zoomAtCenter((zoom) => stepZoom(zoom, "out")),
    zoomTo: (zoom: number) => zoomAtCenter(() => zoom),
  };
}
