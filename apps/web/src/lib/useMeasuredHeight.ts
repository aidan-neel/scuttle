import {
  type AnimationPlaybackControls,
  animate,
  cancelFrame,
  frame,
  motionValue,
  useReducedMotion,
} from "motion/react";
import { type RefObject, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { reducedMotionClipMs, settleSpring } from "./motion.ts";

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
}

interface HeightSpring {
  readonly ease: () => void;
  readonly enter: () => void;
  readonly track: (px: number) => void;
  readonly hold: (on: boolean) => void;
  readonly stop: () => void;
}

const createHeightSpring = (box: HTMLElement, still: boolean, rest: () => void): HeightSpring => {
  const height = motionValue(box.getBoundingClientRect().height);
  let run: AnimationPlaybackControls | null = null;
  let travelPx = 0;
  let unclip: ReturnType<typeof setTimeout> | null = null;
  let pinned = false;
  let holding = false;
  let starting = false;

  const paint = (px: number) => {
    if (pinned) box.style.height = `${px}px`;
  };
  const unsubscribe = height.on("change", paint);

  const release = () => {
    pinned = false;
    box.style.height = "";
    box.style.overflowY = "";
  };

  const settle = () => {
    if (starting || run !== null || unclip !== null) return;
    if (holding) {
      box.style.overflowY = "";
      return;
    }
    release();
    rest();
  };

  const natural = () => {
    if (!pinned) return box.getBoundingClientRect().height;
    box.style.height = "";
    const px = box.getBoundingClientRect().height;
    box.style.height = `${height.get()}px`;
    return px;
  };

  const pin = (px: number) => {
    pinned = true;
    height.jump(px);
    paint(px);
  };

  const clipBriefly = () => {
    if (unclip !== null) clearTimeout(unclip);
    box.style.overflowY = "clip";
    unclip = setTimeout(() => {
      unclip = null;
      settle();
    }, reducedMotionClipMs);
  };

  const ease = () => {
    const to = natural();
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
      if (!pinned) height.jump(px);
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
  { content, morphKey, holding = false, fromZero = false, onRest }: MeasuredHeightOptions = {},
) {
  const still = useReducedMotion() === true;
  const [enters] = useState(fromZero);
  const engine = useRef<HeightSpring | null>(null);
  const morphedKey = useRef(morphKey);
  const rested = useEffectEvent(() => onRest?.());

  useLayoutEffect(() => {
    const element = box.current;
    if (element === null) return;
    const heightSpring = createHeightSpring(element, still, rested);
    engine.current = heightSpring;
    if (enters) heightSpring.enter();
    const followed = content?.current ?? null;
    const observer =
      followed === null
        ? new ResizeObserver(([entry]) =>
            heightSpring.track(entry?.borderBoxSize[0]?.blockSize ?? 0),
          )
        : new ResizeObserver(heightSpring.ease);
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
