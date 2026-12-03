export const INITIAL_VISIBLE_TURNS = 24;
export const LOAD_EARLIER_BATCH = 24;
export const FIRST_PAINT_TURNS = 2;
export const FILL_STEP_TURNS = 4;

export function computeInitialVisibleStart(total: number, windowSize: number): number {
  if (total <= 0) return 0;
  return Math.max(0, total - Math.max(0, windowSize));
}

export function expandVisibleStart(currentStart: number, batchSize: number): number {
  if (currentStart <= 0) return 0;
  return Math.max(0, currentStart - Math.max(0, batchSize));
}

/**
 * The turns of one thread that are mounted run from `start` to the newest. A thread opens with
 * only its newest turns mounted and then fills back to `fillTo`, so `start > fillTo` means the
 * fill is still running. `firstPaint` holds the turns mounted before the thread first painted.
 */
export interface TurnWindow {
  readonly threadId: string;
  readonly start: number;
  readonly fillTo: number;
  readonly firstPaint: { readonly from: number; readonly to: number };
}

export const openTurnWindow = (threadId: string, total: number): TurnWindow => {
  const fillTo = computeInitialVisibleStart(total, INITIAL_VISIBLE_TURNS);
  const start = Math.max(fillTo, computeInitialVisibleStart(total, FIRST_PAINT_TURNS));
  return { threadId, start, fillTo, firstPaint: { from: start, to: total } };
};

export const turnWindowFor = (window: TurnWindow, threadId: string, total: number): TurnWindow => {
  if (window.threadId !== threadId) return openTurnWindow(threadId, total);
  if (window.start <= total) return window;
  return { ...window, start: total, fillTo: Math.min(window.fillTo, total) };
};

export const isFilling = (window: TurnWindow): boolean => window.start > window.fillTo;

/** True until the fill mounts its first step, which only runs after the first paint. */
export const isCovering = (window: TurnWindow): boolean =>
  isFilling(window) && window.start === window.firstPaint.from;

export const inFirstPaint = (window: TurnWindow, index: number): boolean =>
  index >= window.firstPaint.from && index < window.firstPaint.to;

export const fillTurnWindow = (window: TurnWindow, count: number): TurnWindow => ({
  ...window,
  start: Math.max(window.fillTo, window.start - Math.max(0, count)),
});

/** Leaves the turns that are not mounted yet to "load earlier". */
export const endFill = (window: TurnWindow): TurnWindow => ({ ...window, fillTo: window.start });

/** Grows a covering window whose mounted turns leave part of the viewport empty. */
export const coverTurnWindow = (window: TurnWindow, count: number): TurnWindow => {
  const { start } = fillTurnWindow(window, count);
  return { ...window, start, firstPaint: { ...window.firstPaint, from: start } };
};

export const loadEarlierTurns = (window: TurnWindow): TurnWindow => {
  const start = expandVisibleStart(Math.min(window.start, window.fillTo), LOAD_EARLIER_BATCH);
  return { ...window, start, fillTo: start };
};

/** How many more turns to mount so the mounted ones are at least as tall as the viewport. */
export const turnsToCover = (
  mounted: number,
  mountedHeightPx: number,
  viewportHeightPx: number,
): number => {
  if (mountedHeightPx >= viewportHeightPx) return 0;
  if (mounted <= 0 || mountedHeightPx <= 0) return FILL_STEP_TURNS;
  return Math.ceil(((viewportHeightPx - mountedHeightPx) * mounted) / mountedHeightPx);
};
