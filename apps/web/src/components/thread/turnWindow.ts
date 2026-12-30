export const INITIAL_VISIBLE_TURNS = 24;
export const LOAD_EARLIER_BATCH = 24;
/** Loading one earlier batch never crosses this, so a trimmed window doesn't refill and trim again. */
export const CROWDED_TURNS = INITIAL_VISIBLE_TURNS + LOAD_EARLIER_BATCH;
export const FIRST_PAINT_TURNS = 2;
export const FILL_STEP_TURNS = 4;

/** Fired on the transcript scroller by select all, so the turn window mounts every turn first. */
export const REVEAL_ALL_TURNS_EVENT = "scuttle:reveal-all-turns";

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
 * fill is still running. Turns from `eagerFrom` on were mounted for the first paint or arrived
 * after it. Turns below `revealedTo` were mounted by a jump or "load earlier".
 */
export interface TurnWindow {
  readonly threadId: string;
  readonly start: number;
  readonly fillTo: number;
  readonly eagerFrom: number;
  readonly revealedTo: number;
}

export const openTurnWindow = (threadId: string, total: number): TurnWindow => {
  const fillTo = computeInitialVisibleStart(total, INITIAL_VISIBLE_TURNS);
  const start = Math.max(fillTo, computeInitialVisibleStart(total, FIRST_PAINT_TURNS));
  return { threadId, start, fillTo, eagerFrom: start, revealedTo: 0 };
};

export const turnWindowFor = (window: TurnWindow, threadId: string, total: number): TurnWindow => {
  if (window.threadId !== threadId) return openTurnWindow(threadId, total);
  if (window.eagerFrom <= total) return window;
  return {
    ...window,
    start: Math.min(window.start, total),
    fillTo: Math.min(window.fillTo, total),
    eagerFrom: total,
    revealedTo: Math.min(window.revealedTo, total),
  };
};

export const isFilling = (window: TurnWindow): boolean => window.start > window.fillTo;

/** True until the fill mounts its first step, which only runs after the first paint. */
export const isCovering = (window: TurnWindow): boolean =>
  isFilling(window) && window.start === window.eagerFrom;

/**
 * A turn the reader has seen at full height never switches to `content-visibility: auto`. WebKit
 * would lay it out at its placeholder height for a frame and move the view. WebKit also leaves a
 * turn out of the accessibility tree when a jump or "load earlier" mounts it with that property.
 */
export const rendersEagerly = (window: TurnWindow, index: number): boolean =>
  index >= window.eagerFrom || index < window.revealedTo;

const revealFrom = (window: TurnWindow, start: number): TurnWindow => ({
  ...window,
  start,
  fillTo: start,
  revealedTo: Math.max(window.revealedTo, window.start),
});

export const fillTurnWindow = (window: TurnWindow, count: number): TurnWindow => ({
  ...window,
  start: Math.max(window.fillTo, window.start - Math.max(0, count)),
});

/** Leaves the turns that are not mounted yet to "load earlier". */
export const endFill = (window: TurnWindow): TurnWindow => ({ ...window, fillTo: window.start });

/** Grows a covering window whose mounted turns leave part of the viewport empty. */
export const coverTurnWindow = (window: TurnWindow, count: number): TurnWindow => {
  const { start } = fillTurnWindow(window, count);
  return { ...window, start, eagerFrom: start };
};

export const loadEarlierTurns = (window: TurnWindow): TurnWindow =>
  revealFrom(window, expandVisibleStart(Math.min(window.start, window.fillTo), LOAD_EARLIER_BATCH));

/** Mounts every turn from `index` on and ends the fill, so a jump to an earlier turn can reach it. */
export const revealTurn = (window: TurnWindow, index: number): TurnWindow => {
  if (index < 0 || index >= window.start) return window;
  return revealFrom(window, index);
};

export const isCrowded = (window: TurnWindow, total: number): boolean =>
  !isFilling(window) && total - window.start > CROWDED_TURNS;

/** Unmounts all but the newest turns, and never the turn at `keepIndex`, or -1 for none. */
export const trimTurnWindow = (
  window: TurnWindow,
  total: number,
  keepIndex: number,
): TurnWindow => {
  if (!isCrowded(window, total)) return window;
  const newest = computeInitialVisibleStart(total, INITIAL_VISIBLE_TURNS);
  const start = keepIndex < 0 ? newest : Math.min(newest, Math.max(window.start, keepIndex));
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
