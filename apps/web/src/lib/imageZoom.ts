export interface ImageView {
  /** 1 fits the picture to its stage. */
  readonly scale: number;
  readonly x: number;
  readonly y: number;
}

export interface ZoomPoint {
  readonly x: number;
  readonly y: number;
}

export interface ZoomBounds {
  readonly stageWidth: number;
  readonly stageHeight: number;
  /** The picture's size on screen while it fits. */
  readonly fitWidth: number;
  readonly fitHeight: number;
  readonly naturalWidth: number;
}

export const FIT_VIEW: ImageView = { scale: 1, x: 0, y: 0 };
export const STAGE_CENTER: ZoomPoint = { x: 0, y: 0 };
export const ZOOM_STEP = 1.5;

const CLICK_SCALE = 2.5;
const MIN_CEILING = 8;
const NATURAL_CEILING = 6;
const FIT_SNAP = 1.01;

/** Fit scales a large picture down, so its real pixels are more than one step away. */
const naturalScale = (bounds: ZoomBounds) =>
  bounds.fitWidth > 0 && bounds.naturalWidth > 0 ? bounds.naturalWidth / bounds.fitWidth : 1;

export const maxScale = (bounds: ZoomBounds) =>
  Math.max(MIN_CEILING, naturalScale(bounds) * NATURAL_CEILING);

export const clickScale = (bounds: ZoomBounds) => Math.max(CLICK_SCALE, naturalScale(bounds));

export const zoomPercent = (scale: number, bounds: ZoomBounds) =>
  Math.round((scale / naturalScale(bounds)) * 100);

const clampAxis = (offset: number, shown: number, stage: number) => {
  const reach = Math.max(0, (shown - stage) / 2);
  return Math.min(reach, Math.max(-reach, offset)) + 0;
};

export const clampView = (view: ImageView, bounds: ZoomBounds): ImageView => ({
  scale: view.scale,
  x: clampAxis(view.x, bounds.fitWidth * view.scale, bounds.stageWidth),
  y: clampAxis(view.y, bounds.fitHeight * view.scale, bounds.stageHeight),
});

/** Zooms so the spot under `point`, measured from the stage center, stays where it is. */
export const zoomTo = (
  view: ImageView,
  scale: number,
  point: ZoomPoint,
  bounds: ZoomBounds,
): ImageView => {
  const next = Math.min(maxScale(bounds), Math.max(1, scale));
  if (next < FIT_SNAP) return FIT_VIEW;

  const ratio = next / view.scale;
  return clampView(
    {
      scale: next,
      x: point.x - (point.x - view.x) * ratio,
      y: point.y - (point.y - view.y) * ratio,
    },
    bounds,
  );
};

const LINE_PX = 16;
const WHEEL_RATE = 0.0018;
const PINCH_RATE = 0.01;
const MAX_WHEEL_PX = 160;

/** Trackpad pinches arrive as ctrl+wheel with much smaller deltas than a wheel notch. */
export const wheelFactor = (event: Pick<WheelEvent, "deltaY" | "deltaMode" | "ctrlKey">) => {
  const px = event.deltaMode === 0 ? event.deltaY : event.deltaY * LINE_PX;
  const capped = Math.min(MAX_WHEEL_PX, Math.max(-MAX_WHEEL_PX, px));
  const pinch = event.ctrlKey && Math.abs(px) < 50;
  return Math.exp(-capped * (pinch ? PINCH_RATE : WHEEL_RATE));
};
