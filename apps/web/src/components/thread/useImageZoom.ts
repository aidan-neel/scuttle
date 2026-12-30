import { type PointerEvent as ReactPointerEvent, useEffect, useRef, useState } from "react";
import {
  clampView,
  clickScale,
  FIT_VIEW,
  type ImageView,
  maxScale,
  STAGE_CENTER,
  wheelFactor,
  ZOOM_STEP,
  type ZoomBounds,
  type ZoomPoint,
  zoomPercent,
  zoomTo,
} from "@/lib/imageZoom.ts";

const CLICK_SLOP_PX = 4;

interface Zoomed {
  readonly key: string;
  readonly view: ImageView;
  /** Percent of the picture's real pixels, or null while it fits. */
  readonly percent: number | null;
  readonly atMax: boolean;
  /** Steps glide; wheels, pinches and drags follow the hand. */
  readonly glide: boolean;
}

const fitted = (key: string, glide = false): Zoomed => ({
  key,
  view: FIT_VIEW,
  percent: null,
  atMax: false,
  glide,
});

const measure = (stage: HTMLElement, image: HTMLImageElement): ZoomBounds => ({
  stageWidth: stage.clientWidth,
  stageHeight: stage.clientHeight,
  fitWidth: image.offsetWidth,
  fitHeight: image.offsetHeight,
  naturalWidth: image.naturalWidth,
});

const between = (a: ZoomPoint, b: ZoomPoint): ZoomPoint => ({
  x: (a.x + b.x) / 2,
  y: (a.y + b.y) / 2,
});

const gap = (a: ZoomPoint, b: ZoomPoint) => Math.hypot(a.x - b.x, a.y - b.y);

/** Zoom and pan for one picture. A new `key` starts again from the fitted view. */
export const useImageZoom = (key: string) => {
  const [stage, setStage] = useState<HTMLDivElement | null>(null);
  const imageRef = useRef<HTMLImageElement>(null);
  const pointers = useRef(new Map<number, ZoomPoint>());
  const travel = useRef(0);
  const [stored, setZoomed] = useState<Zoomed>(() => fitted(key));
  const zoomed = stored.key === key ? stored : fitted(key);

  const update = (glide: boolean, next: (view: ImageView, bounds: ZoomBounds) => ImageView) => {
    const image = imageRef.current;
    if (stage === null || image === null) return;

    const bounds = measure(stage, image);
    setZoomed((current) => {
      const from = current.key === key ? current.view : FIT_VIEW;
      const view = next(from, bounds);
      if (view.scale === from.scale && view.x === from.x && view.y === from.y) return current;
      if (view.scale === 1) return fitted(key, glide);

      return {
        key,
        view,
        percent: zoomPercent(view.scale, bounds),
        atMax: view.scale >= maxScale(bounds) - 0.001,
        glide,
      };
    });
  };

  const fromCenter = (event: { readonly clientX: number; readonly clientY: number }): ZoomPoint => {
    const box = stage?.getBoundingClientRect();
    if (box === undefined) return STAGE_CENTER;
    return {
      x: event.clientX - box.left - box.width / 2,
      y: event.clientY - box.top - box.height / 2,
    };
  };

  const zoomIn = () =>
    update(true, (view, bounds) => zoomTo(view, view.scale * ZOOM_STEP, STAGE_CENTER, bounds));
  const zoomOut = () =>
    update(true, (view, bounds) => zoomTo(view, view.scale / ZOOM_STEP, STAGE_CENTER, bounds));
  const fit = () => setZoomed(fitted(key, true));

  // React attaches wheel listeners as passive, so the page would scroll or zoom behind the picture.
  useEffect(() => {
    if (stage === null) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const point = fromCenter(event);
      const factor = wheelFactor(event);
      update(false, (view, bounds) => zoomTo(view, view.scale * factor, point, bounds));
    };
    stage.addEventListener("wheel", onWheel, { passive: false });
    return () => stage.removeEventListener("wheel", onWheel);
  }, [stage, fromCenter, update]);

  useEffect(() => {
    if (stage === null) return;
    const observer = new ResizeObserver(() =>
      update(false, (view, bounds) => clampView(view, bounds)),
    );
    observer.observe(stage);
    return () => observer.disconnect();
  }, [stage, update]);

  const release = (event: ReactPointerEvent) => {
    pointers.current.delete(event.pointerId);
  };

  const stageProps = {
    ref: setStage,
    onPointerDown: (event: ReactPointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return;
      if (pointers.current.size === 0) travel.current = 0;
      pointers.current.set(event.pointerId, fromCenter(event));
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove: (event: ReactPointerEvent<HTMLDivElement>) => {
      const before = pointers.current.get(event.pointerId);
      if (before === undefined) return;

      const now = fromCenter(event);
      const other = [...pointers.current].find(([id]) => id !== event.pointerId)?.[1];
      pointers.current.set(event.pointerId, now);
      travel.current += gap(before, now);

      if (other === undefined) {
        if (travel.current < CLICK_SLOP_PX) return;
        const dx = now.x - before.x;
        const dy = now.y - before.y;
        update(false, (view, bounds) =>
          clampView({ scale: view.scale, x: view.x + dx, y: view.y + dy }, bounds),
        );
        return;
      }

      const from = between(before, other);
      const to = between(now, other);
      const ratio = gap(now, other) / Math.max(1, gap(before, other));
      update(false, (view, bounds) => {
        const moved = { ...view, x: view.x + to.x - from.x, y: view.y + to.y - from.y };
        return zoomTo(moved, view.scale * ratio, to, bounds);
      });
    },
    onPointerUp: (event: ReactPointerEvent<HTMLDivElement>) => {
      const single = pointers.current.size === 1 && pointers.current.has(event.pointerId);
      release(event);
      if (!single || travel.current >= CLICK_SLOP_PX) return;

      const point = fromCenter(event);
      update(true, (view, bounds) =>
        view.scale > 1 ? FIT_VIEW : zoomTo(view, clickScale(bounds), point, bounds),
      );
    },
    onPointerCancel: release,
  };

  return { ...zoomed, imageRef, stageProps, zoomIn, zoomOut, fit };
};

export type ImageZoom = ReturnType<typeof useImageZoom>;
