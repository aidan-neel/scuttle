export const AT_BOTTOM_PX = 32;

const SPRING_OMEGA = 30;
const FIRST_FRAME_MS = 1000 / 60;
/** The longest frame a step accounts for (2 frames at 60Hz), so a busy commit never snaps the spring. */
const MAX_FRAME_MS = 34;
const SETTLED_PX = 0.5;
const DRIFT_PX = 1.5;
/**
 * How far short of `scrollHeight - clientHeight` a box at fractional zoom and DPI may clamp its
 * offset. A box that stops within it is at its real end, and easing further only spins frames.
 */
export const CLAMP_BAND_PX = 2;
/** From rest, a follow settles in about 215ms and the reader's own trip in about 160ms. */
const FOLLOW_OMEGA = 46;
const REACH_OMEGA = 70;
/**
 * Upper bound on follow speed (14 px/ms: 233px in a 60Hz frame, 117px at 120Hz, 448px across a
 * 32ms hitch). High enough that normal sends and streaming bursts ride the pure spring curve with
 * genuine ease-in, while a stalled frame over a huge gap still reads as motion instead of a cut.
 */
const FOLLOW_MAX_PX_PER_MS = 14;

export const followStepCapPx = (dtMs: number): number => dtMs * FOLLOW_MAX_PX_PER_MS;

/** `follow` keeps a pinned view on content that grew; `reach` is the reader asking for the end. */
export type ScrollPace = "follow" | "reach";

export interface ScrollBox {
  scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}

export interface FrameClock {
  /** `frameMs` names the frame, as `document.timeline.currentTime` does inside it. */
  readonly request: (callback: (frameMs: number) => void) => number;
  readonly cancel: (id: number) => void;
  readonly nowMs?: () => number;
}

export interface Spring {
  readonly offset: number;
  readonly velocity: number;
}

export const distanceFromBottom = (el: ScrollBox): number =>
  Math.max(0, el.scrollHeight - el.scrollTop - el.clientHeight);

const bottomOf = (el: ScrollBox) => Math.max(0, el.scrollHeight - el.clientHeight);

const RESTING_GROWTH_PX = 24;
const MOVING_GROWTH_PX = 64;
/** A resize this soon after the last one continues the same animation. */
const IN_MOTION_MS = 100;

interface GrowthStep {
  readonly growthPx: number;
  /** Room a dock that shrank in the same frame freed under the view. */
  readonly freedPx: number;
  readonly sinceResizeMs: number;
  readonly easing: boolean;
}

/**
 * How much of a content growth a pinned view takes in the same frame instead of easing to it.
 * What reads as a jump is the content above moving, so growth that fills room a shrinking dock
 * freed doesn't count. Growth that continues a moving layout is carried up to a step per elapsed
 * frame, so a dropped frame under load doesn't turn an animation into a pop. A big step out of a
 * resting layout is a pop, and the view eases to it.
 */
export const carriedGrowthPx = ({
  growthPx,
  freedPx,
  sinceResizeMs,
  easing,
}: GrowthStep): number => {
  if (growthPx <= 0) return 0;
  const moving = sinceResizeMs <= IN_MOTION_MS;
  const frames = moving ? Math.max(1, sinceResizeMs / FIRST_FRAME_MS) : 1;
  const capPx = (moving || easing ? MOVING_GROWTH_PX : RESTING_GROWTH_PX) * frames;
  return growthPx - Math.max(0, freedPx) <= capPx ? growthPx : 0;
};

/**
 * Whether growth a height engine reported can be one frame of its paced move. Its steps are
 * bounded, so more than that arrived beside it, such as an anchored turn's reserve, and eases.
 */
export const isPacedGrowth = (growthPx: number): boolean =>
  growthPx > 0 && growthPx <= MOVING_GROWTH_PX;

interface ResizeStep extends Omit<GrowthStep, "freedPx"> {
  readonly viewportShrinkPx: number;
}

/**
 * How far a pinned view's offset moves with a resize in the same frame. A dock that grows under
 * the view pushes the end down by its growth, unless content that sizes to the view, such as an
 * anchored turn's reserve, shrinks with it and keeps the end where it was.
 */
export const carriedScrollPx = ({ viewportShrinkPx, growthPx, ...step }: ResizeStep): number => {
  if (growthPx < 0) return viewportShrinkPx + Math.min(0, Math.max(growthPx, -viewportShrinkPx));
  return viewportShrinkPx + carriedGrowthPx({ growthPx, freedPx: -viewportShrinkPx, ...step });
};

/**
 * One frame of a critically damped spring pulling `offset` to zero. The closed form stays stable
 * for any frame length, and from rest it settles in about 250ms without overshooting.
 */
export const stepSpring = (
  { offset, velocity }: Spring,
  dtMs: number,
  omega = SPRING_OMEGA,
): Spring => {
  const dt = dtMs / 1000;
  const decay = Math.exp(-omega * dt);
  const drive = (velocity + omega * offset) * dt;

  return {
    offset: (offset + drive) * decay,
    velocity: (velocity - omega * drive) * decay,
  };
};

// Paced by when each frame began, not by when its callback ran: callbacks drift a few ms within
// their frames, and a step sized by that drift would paint more than its frame's share.
const animationFrames: FrameClock = {
  request: (callback) => requestAnimationFrame(callback),
  cancel: (id) => cancelAnimationFrame(id),
  nowMs: () => performance.now(),
};

interface Run {
  readonly el: ScrollBox;
  frameId: number;
  pace: ScrollPace;
  /** The offset this run last wrote, which layout may have moved since. */
  position: number;
  velocity: number;
  startedMs: number | null;
  lastMs: number | null;
}

export interface AutoScroller {
  readonly isActive: () => boolean;
  readonly toBottom: (el: ScrollBox, smooth: boolean, pace?: ScrollPace) => void;
  /** Moves a running ease and its box by `px` together, so it keeps its distance from the end. */
  readonly shift: (px: number) => void;
  readonly cancel: () => void;
}

/**
 * Where a run that last wrote `position` stands now. Real layout shifts beyond sub-pixel zoom
 * rounding (scroll anchoring, prepend corrections, or clamping to a shorter end) are adopted;
 * sub-pixel DPR/zoom rounding noise is ignored so the spring stays continuous.
 */
const standingAt = (position: number, scrollTop: number) =>
  Math.abs(scrollTop - position) > DRIFT_PX ? scrollTop : position;

/**
 * Eases a scroll box to its bottom one animation frame at a time with a critically damped spring.
 * The target is read every frame, so content that keeps growing extends the same run instead of
 * starting a new one. Each step follows the time that really passed, so a busy frame keeps pace
 * instead of slowing the trip, and no step moves the view up or past the end. A follow step is
 * capped by `followStepCapPx`, so a stalled frame never cuts across a long gap; the reader's own
 * trip (`reach`) is not. Callers cancel the run when the reader takes over.
 */
export const makeAutoScroller = (
  onEnd: (el: ScrollBox) => void,
  clock: FrameClock = animationFrames,
): AutoScroller => {
  let run: Run | null = null;
  let observedFrameMs = FIRST_FRAME_MS;

  const cancel = () => {
    if (run !== null) clock.cancel(run.frameId);
    run = null;
  };

  const land = (el: ScrollBox) => {
    cancel();
    el.scrollTop = Math.max(el.scrollTop, bottomOf(el));
    onEnd(el);
  };

  const firstFrameDt = (startedMs: number | null, frameMs: number): number => {
    if (startedMs === null) return observedFrameMs;
    const elapsed = frameMs - startedMs;
    if (elapsed <= 0) return observedFrameMs;
    return Math.min(observedFrameMs, Math.max(2, elapsed));
  };

  const tick = (frameMs: number) => {
    if (run === null) return;

    const rawDt = run.lastMs === null ? null : Math.max(0, frameMs - run.lastMs);
    if (rawDt !== null && rawDt >= 3 && rawDt <= 34) {
      observedFrameMs = observedFrameMs * 0.7 + rawDt * 0.3;
    }
    const dtMs =
      rawDt === null ? firstFrameDt(run.startedMs, frameMs) : Math.min(MAX_FRAME_MS, rawDt);
    run.lastMs = frameMs;

    const { el } = run;
    const standingTop = el.scrollTop;
    run.position = standingAt(run.position, standingTop);
    const distancePx = bottomOf(el) - run.position;
    if (distancePx <= SETTLED_PX) {
      land(el);
      return;
    }

    const omega = run.pace === "reach" ? REACH_OMEGA : FOLLOW_OMEGA;
    // No faster than the spring can stop from, so an end that came closer is never overshot.
    const velocity = Math.min(run.velocity, omega * distancePx);
    const sprung = stepSpring({ offset: -distancePx, velocity }, dtMs, omega);
    const capPx = run.pace === "follow" ? followStepCapPx(dtMs) : Number.POSITIVE_INFINITY;
    const leftPx = Math.max(Math.min(distancePx, -sprung.offset), distancePx - capPx);
    if (leftPx <= SETTLED_PX) {
      land(el);
      return;
    }

    const stepPx = distancePx - leftPx;
    run.position += stepPx;
    run.velocity = Math.max(0, Math.min(sprung.velocity, (stepPx / Math.max(dtMs, 1)) * 1000));
    el.scrollTop = Math.max(el.scrollTop, run.position);
    // A write the box clamped without moving at all means its real end sits short of the
    // computed one, as at fractional zoom and DPI; easing on would spin a frame loop forever.
    if (el.scrollTop <= standingTop && run.position - el.scrollTop > SETTLED_PX) {
      land(el);
      return;
    }
    run.frameId = clock.request(tick);
  };

  const toBottom = (el: ScrollBox, smooth: boolean, pace: ScrollPace = "follow") => {
    if (!smooth || distanceFromBottom(el) <= CLAMP_BAND_PX) {
      land(el);
      return;
    }

    if (run?.el === el) {
      if (pace === "reach") run.pace = pace;
      return;
    }

    cancel();
    run = {
      el,
      frameId: clock.request(tick),
      pace,
      position: el.scrollTop,
      velocity: 0,
      startedMs: clock.nowMs?.() ?? null,
      lastMs: null,
    };
  };

  const shift = (px: number) => {
    if (run === null) return;
    const shifted = run.position + px;
    run.el.scrollTop = px >= 0 ? Math.max(run.el.scrollTop, shifted) : shifted;
    run.position = run.el.scrollTop;
  };

  return { isActive: () => run !== null, toBottom, shift, cancel };
};
