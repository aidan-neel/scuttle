import {
  type AnimationPlaybackControls,
  animate,
  cancelFrame,
  frame,
  frameData,
  motionValue,
  type Transition,
  useReducedMotion,
} from "motion/react";
import {
  createContext,
  type RefObject,
  use,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { reducedMotionClipMs, settleSpring } from "./motion.ts";

const ignoreStep = () => {};
const noLag = () => 0;

/** The most a box moves in one frame, so a long frame never paints a spring's step as a jump. */
export const MAX_PAINTED_STEP_PX = 32;

/** Paints a box at `paintedPx` one step toward `targetPx` in the frame that began at `frameMs`. */
export type StepBudget = (frameMs: number, paintedPx: number, targetPx: number) => number;

/**
 * One painted step a frame, shared by every box that paints in it. Boxes that grow in the same
 * frame add up to at most one step, and so do boxes that shrink, so a row below two stacked boxes
 * never moves further in a frame than it would below one.
 */
export const createStepBudget = (maxPx = MAX_PAINTED_STEP_PX): StepBudget => {
  let budgetFrameMs = Number.NaN;
  let grownPx = 0;
  let shrunkPx = 0;

  return (frameMs, paintedPx, targetPx) => {
    if (frameMs !== budgetFrameMs) {
      budgetFrameMs = frameMs;
      grownPx = 0;
      shrunkPx = 0;
    }

    if (targetPx >= paintedPx) {
      const px = Math.min(targetPx - paintedPx, maxPx - grownPx);
      grownPx += px;
      return paintedPx + px;
    }

    const px = Math.min(paintedPx - targetPx, maxPx - shrunkPx);
    shrunkPx += px;
    return paintedPx - px;
  };
};

const pageStepBudget = createStepBudget();

/**
 * Closes a box from `fromPx` to nothing on `transition`, painting at most the page's one shared
 * step a frame, so a loaded browser that paints two of the spring's frames together still never
 * moves the rows below in one jump. `closed` settles once the box is fully shut.
 */
export const closeHeight = (box: HTMLElement, fromPx: number, transition: Transition) => {
  const height = motionValue(fromPx);
  let paintedPx = fromPx;
  let shut = ignoreStep;
  const closed = new Promise<void>((resolve) => {
    shut = resolve;
  });
  const draw = () => {
    paintedPx = pageStepBudget(frameData.timestamp, paintedPx, height.get());
    box.style.height = `${paintedPx}px`;
    if (paintedPx > 0) return;
    cancelFrame(draw);
    shut();
  };

  box.style.height = `${fromPx}px`;
  const run = animate(height, 0, transition);
  frame.render(draw, true);

  return {
    closed,
    stop: () => {
      run.stop();
      cancelFrame(draw);
    },
  };
};

/**
 * Told right after a height engine paints a step, inside the frame that paints it, so a scroll
 * view that keeps the end in view moves with the step before anything draws.
 */
export const HeightStepContext = createContext<() => void>(ignoreStep);

/** For boxes nothing will replace: a view that follows the end moves up with them as they leave. */
export const holdNoRoom = () => ignoreStep;

/**
 * Told as a box starts to leave, before it gives any height back, so a scroll view that follows
 * the end can keep that height as blank room and hold the text in view still. The box calls what
 * it returns once it is gone.
 */
export const HoldEndContext = createContext<() => () => void>(holdNoRoom);

/**
 * How far a scroll view that follows the end still has to travel to reach it: zero at rest. A box
 * that opens as it lands stays that far short of its content, so its end shows only once the view
 * has landed and the end never slides on after it appears.
 */
export const FollowTravelContext = createContext<() => number>(() => 0);

/** Calls the nearest `HeightStepContext` once the frame's renders are done. */
export const useReportHeightStep = () => {
  const stepped = use(HeightStepContext);
  return () => {
    if (stepped !== ignoreStep) frame.postRender(stepped);
  };
};

interface MeasuredHeightOptions {
  /** The box's content. The box follows its every resize instead of moving only on `morphKey`. */
  readonly content?: RefObject<HTMLElement | null> | undefined;
  /** A new key eases the box from its last painted height to the height it now lays out at. */
  readonly morphKey?: unknown;
  /** Keeps an inline height between resizes, as while a reply still types in. */
  readonly holding?: boolean;
  /** Grows the box from zero when it mounts, for content that just arrived. */
  readonly fromZero?: boolean;
  /** Called each time the box comes to rest and gives its height back to layout. */
  readonly onRest?: () => void;
  /** Holds an opening box this far short of its content, as `FollowTravelContext` reports. */
  readonly lag?: (() => number) | undefined;
}

interface HeightSpring {
  readonly ease: (contentPx?: number) => void;
  readonly enter: () => void;
  readonly track: (px: number) => void;
  readonly hold: (on: boolean) => void;
  readonly stop: () => void;
}

const createHeightSpring = (
  box: HTMLElement,
  content: HTMLElement | null,
  still: boolean,
  rest: () => void,
  stepped: () => void,
  lag: () => number,
): HeightSpring => {
  // The height stays unknown until the first resize or ease, so mounting never forces a layout.
  const height = motionValue(0);
  let measured = false;
  let run: AnimationPlaybackControls | null = null;
  let travelPx = 0;
  let goalPx = 0;
  let unclip: ReturnType<typeof setTimeout> | null = null;
  let pinned = false;
  let holding = false;
  let starting = false;
  let paintedPx = 0;
  let chromePx: number | null = null;

  const paintAt = (px: number) => {
    paintedPx = px;
    box.style.height = `${px}px`;
    stepped();
  };

  const draw = () => {
    if (!pinned) return;
    const target = height.get();
    const opening = goalPx > paintedPx;
    const shownPx = opening ? Math.min(target, Math.max(0, goalPx - lag())) : target;
    paintAt(pageStepBudget(frameData.timestamp, paintedPx, shownPx));
    if (paintedPx !== target) {
      frame.render(draw);
      return;
    }
    if (run === null) settle();
  };
  const unsubscribe = height.on("change", () => {
    if (pinned) frame.render(draw);
  });

  const release = () => {
    cancelFrame(draw);
    pinned = false;
    box.style.height = "";
    box.style.overflowY = "";
    stepped();
  };

  const settle = () => {
    if (starting || run !== null || unclip !== null) return;
    if (pinned && paintedPx !== height.get()) return;
    if (holding) {
      box.style.overflowY = "";
      return;
    }
    // Content that grew in a commit this frame's resize callbacks haven't seen yet would show all
    // at once when the clip comes off, so the box eases on to it instead.
    if (pinned && Math.abs(natural() - paintedPx) >= 0.5) {
      ease();
      return;
    }
    release();
    rest();
  };

  const contentHeight = (followed: HTMLElement, contentPx: number | undefined) =>
    contentPx ?? followed.getBoundingClientRect().height;

  // The content lays out the same whether or not the box is pinned, so once the box's own padding
  // is known, a pinned box reads its natural height off the content without unpinning to measure.
  const natural = (contentPx?: number) => {
    if (pinned && content !== null && chromePx !== null) {
      return contentHeight(content, contentPx) + chromePx;
    }
    if (pinned) box.style.height = "";
    const px = box.getBoundingClientRect().height;
    if (content !== null) chromePx = px - content.getBoundingClientRect().height;
    if (pinned) box.style.height = `${paintedPx}px`;
    return px;
  };

  const pin = (px: number) => {
    measured = true;
    pinned = true;
    height.jump(px);
    paintAt(px);
  };

  const clipBriefly = () => {
    if (unclip !== null) clearTimeout(unclip);
    box.style.overflowY = "clip";
    unclip = setTimeout(() => {
      unclip = null;
      settle();
    }, reducedMotionClipMs);
  };

  const ease = (contentPx?: number) => {
    const to = natural(contentPx);
    if (!measured) {
      measured = true;
      height.jump(to);
    }
    if (Math.abs(to - height.get()) < 0.5) {
      if (run === null) settle();
      return;
    }
    if (still) {
      height.jump(to);
      clipBriefly();
      return;
    }
    if (!pinned) pin(height.get());
    box.style.overflowY = "clip";
    goalPx = to;
    // A run keeps the pace of the widest gap it has had to close, so a retarget never kicks it,
    // while a reply that streams in a line at a time stays snappy.
    const gapPx = Math.abs(to - height.get());
    travelPx = run === null ? gapPx : Math.max(travelPx, gapPx);
    const next = animate(height, to, settleSpring(travelPx));
    run = next;
    void next.then(() => {
      if (run !== next) return;
      run = null;
      settle();
    });
  };

  const start = () => {
    starting = false;
    ease();
  };

  return {
    ease,
    enter: () => {
      if (still) {
        ease();
        return;
      }
      pin(0);
      box.style.overflowY = "clip";
      // The spring starts on the first frame, so a slow commit doesn't paint it already partway open.
      starting = true;
      frame.update(start);
    },
    track: (px) => {
      if (pinned) return;
      measured = true;
      height.jump(px);
    },
    hold: (on) => {
      holding = on && !still;
      if (holding && !pinned) pin(natural());
      settle();
    },
    stop: () => {
      cancelFrame(start);
      starting = false;
      run?.stop();
      run = null;
      if (unclip !== null) clearTimeout(unclip);
      unclip = null;
      unsubscribe();
      release();
    },
  };
};

/**
 * Eases a box's height toward the height it lays out at, so whatever sits below rides along
 * instead of jumping. The box carries an inline height only while it moves or holds, and a clip
 * only while it moves, so focus rings at its edges show while it holds between steps.
 * Reduced motion skips the spring but clips the box briefly, so a layer that leaves fades inside.
 */
export function useMeasuredHeight(
  box: RefObject<HTMLElement | null>,
  {
    content,
    morphKey,
    holding = false,
    fromZero = false,
    onRest,
    lag = noLag,
  }: MeasuredHeightOptions = {},
) {
  const still = useReducedMotion() === true;
  const [enters] = useState(fromZero);
  const engine = useRef<HeightSpring | null>(null);
  const morphedKey = useRef(morphKey);
  const rested = useEffectEvent(() => onRest?.());
  const reportStep = useReportHeightStep();
  const stepped = useEffectEvent(reportStep);
  const lagged = useEffectEvent(lag);

  useLayoutEffect(() => {
    const element = box.current;
    if (element === null) return;
    const followed = content?.current ?? null;
    const heightSpring = createHeightSpring(element, followed, still, rested, stepped, lagged);
    engine.current = heightSpring;
    if (enters) heightSpring.enter();
    const observer =
      followed === null
        ? new ResizeObserver(([entry]) =>
            heightSpring.track(entry?.borderBoxSize?.[0]?.blockSize ?? 0),
          )
        : new ResizeObserver(([entry]) => heightSpring.ease(entry?.borderBoxSize?.[0]?.blockSize));
    observer.observe(followed ?? element);
    return () => {
      observer.disconnect();
      heightSpring.stop();
      engine.current = null;
    };
  }, [box, content, enters, still]);

  useLayoutEffect(() => {
    engine.current?.hold(holding);
  }, [box, content, enters, holding, still]);

  useLayoutEffect(() => {
    if (morphedKey.current === morphKey) return;
    morphedKey.current = morphKey;
    engine.current?.ease();
  }, [morphKey]);
}
