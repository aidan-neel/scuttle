export const AT_BOTTOM_PX = 32;

const SPRING_OMEGA = 30;
const FIRST_FRAME_MS = 1000 / 60;
const MAX_FRAME_MS = 64;
const SETTLED_PX = 0.5;
const DRIFT_PX = 1.5;
/**
 * The most a follow the reader didn't ask for moves the view in a 60Hz frame, however far it goes,
 * counting what a shift or layout moved. Rows on screen move with it, so it stays under 40px.
 */
export const MAX_FOLLOW_STEP_PX = 38;
/**
 * A trip the reader asked for from further than this moves faster, so its lead covers the extra
 * distance in about `REACH_FRAMES` frames. A nearer one keeps the follow's pace on screen.
 */
const REACH_NEAR_PX = 1_200;
const REACH_FRAMES = 10;
const FOLLOW_OMEGA = 56;
const REACH_OMEGA = 64;

/** `follow` keeps a pinned view on content that grew; `reach` is the reader asking for the end. */
export type ScrollPace = "follow" | "reach";

export interface ScrollBox {
  scrollTop: number;
  readonly scrollHeight: number;
  readonly clientHeight: number;
}

export interface FrameClock {
  /** `frameMs` names the frame, as `document.timeline.currentTime` does inside it. */
  readonly request: (callback: (nowMs: number, frameMs: number) => void) => number;
  readonly cancel: (id: number) => void;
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

// A frame's timestamp is when it began, which can trail a busy frame's callback by tens of
// milliseconds. The step is paced by when it actually runs.
const animationFrames: FrameClock = {
  request: (callback) => requestAnimationFrame((frameMs) => callback(performance.now(), frameMs)),
  cancel: (id) => cancelAnimationFrame(id),
};

interface Run {
  readonly el: ScrollBox;
  frameId: number;
  pace: ScrollPace;
  position: number;
  velocity: number;
  /** How far ahead of the view the point the spring chases is. It nears the end at `leadPx` a frame. */
  gapPx: number;
  leadPx: number;
  lastMs: number | null;
  movedPx: number;
  /** What the last frame's step moved the view, and that frame, which `yieldStep` can take back. */
  steppedPx: number;
  steppedFrameMs: number;
  /** A shrink reported in a frame before its step, which that step leaves out. */
  yieldedPx: number;
  yieldedFrameMs: number;
}

interface AutoScroller {
  readonly isActive: () => boolean;
  readonly toBottom: (el: ScrollBox, smooth: boolean, pace?: ScrollPace) => void;
  /** Moves a running ease and its box by `px` together, so it keeps its distance from the end. */
  readonly shift: (px: number) => void;
  /**
   * Content above the end shrank by `px` in frame `frameMs` and moved what is below it up on
   * screen. The ease takes that much off its own step in that frame, whether it stepped already or
   * steps later, never more, so the two never add up past one step and the rows above the shrink
   * never move back.
   */
  readonly yieldStep: (px: number, frameMs: number) => void;
  readonly cancel: () => void;
}

/**
 * Eases a scroll box to its bottom one animation frame at a time. The target is read every
 * frame, so content that keeps growing extends the same run instead of starting a new one, and
 * an offset that layout moved between frames becomes the new start. The spring chases a lead that
 * nears the end at a capped pace, so the view eases in from rest, glides, and eases out with no
 * speed cliff and no overshoot. Callers cancel the run when the reader takes over.
 */
export const makeAutoScroller = (
  onEnd: (el: ScrollBox) => void,
  clock: FrameClock = animationFrames,
): AutoScroller => {
  let run: Run | null = null;

  const cancel = () => {
    if (run !== null) clock.cancel(run.frameId);
    run = null;
  };

  const land = (el: ScrollBox) => {
    cancel();
    el.scrollTop = bottomOf(el);
    onEnd(el);
  };

  const tick = (nowMs: number, frameMs: number) => {
    if (run === null) return;

    const dtMs =
      run.lastMs === null
        ? FIRST_FRAME_MS
        : Math.min(MAX_FRAME_MS, Math.max(0, nowMs - run.lastMs));
    run.lastMs = nowMs;

    const { el } = run;
    const target = bottomOf(el);
    const driftPx = el.scrollTop - run.position;
    if (Math.abs(driftPx) > DRIFT_PX) {
      run.position = el.scrollTop;
      run.movedPx += driftPx;
    }

    const distancePx = target - run.position;
    if (distancePx <= SETTLED_PX) {
      land(el);
      return;
    }

    if (run.pace === "reach") {
      run.leadPx = Math.max(run.leadPx, (distancePx - REACH_NEAR_PX) / REACH_FRAMES);
    }
    const omega = run.pace === "reach" ? REACH_OMEGA : FOLLOW_OMEGA;
    const maxVelocity = (run.leadPx * 1000) / FIRST_FRAME_MS;
    run.gapPx = Math.min(distancePx, run.gapPx + (run.leadPx * dtMs) / FIRST_FRAME_MS);
    const sprung = stepSpring({ offset: -run.gapPx, velocity: run.velocity }, dtMs, omega);
    const yieldedPx = run.yieldedFrameMs === frameMs ? run.yieldedPx : 0;
    // A frame that ran long doesn't catch up, so a stall never paints as a jump.
    const roomPx =
      (run.leadPx * Math.min(dtMs, FIRST_FRAME_MS)) / FIRST_FRAME_MS - Math.abs(run.movedPx);
    const sprungPx = Math.min(run.gapPx + sprung.offset, run.gapPx, roomPx);
    const stepPx = Math.max(0, sprungPx - yieldedPx);
    run.movedPx = 0;
    run.yieldedPx = 0;
    const leftPx = distancePx - stepPx;
    if (leftPx <= SETTLED_PX) {
      land(el);
      return;
    }

    run.steppedPx = stepPx;
    run.steppedFrameMs = frameMs;
    run.position = target - leftPx;
    run.gapPx -= stepPx;
    run.velocity = Math.max(0, Math.min(sprung.velocity, maxVelocity));
    el.scrollTop = run.position;
    run.frameId = clock.request(tick);
  };

  const toBottom = (el: ScrollBox, smooth: boolean, pace: ScrollPace = "follow") => {
    if (!smooth || distanceFromBottom(el) <= SETTLED_PX) {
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
      gapPx: 0,
      leadPx: MAX_FOLLOW_STEP_PX,
      lastMs: null,
      movedPx: 0,
      steppedPx: 0,
      steppedFrameMs: Number.NaN,
      yieldedPx: 0,
      yieldedFrameMs: Number.NaN,
    };
  };

  const shift = (px: number) => {
    if (run === null) return;
    run.position += px;
    run.movedPx += px;
    run.el.scrollTop = run.position;
  };

  const yieldStep = (px: number, frameMs: number) => {
    if (run === null) return;
    if (run.steppedFrameMs !== frameMs) {
      if (run.yieldedFrameMs !== frameMs) run.yieldedPx = 0;
      run.yieldedFrameMs = frameMs;
      run.yieldedPx += Math.max(0, px);
      return;
    }
    const backPx = Math.min(Math.max(0, px), run.steppedPx);
    run.steppedPx -= backPx;
    run.position -= backPx;
    run.el.scrollTop = run.position;
  };

  return { isActive: () => run !== null, toBottom, shift, yieldStep, cancel };
};
