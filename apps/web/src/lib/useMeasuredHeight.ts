import {
  type AnimationPlaybackControls,
  animate,
  motionValue,
  useReducedMotion,
} from "motion/react";
import { type RefObject, useLayoutEffect, useRef, useState } from "react";
import { reducedMotionClipMs, spring } from "./motion.ts";

interface MeasuredHeightOptions {
  /** The box's content. The box follows its every resize instead of moving only on `morphKey`. */
  readonly content?: RefObject<HTMLElement | null> | undefined;
  /** A new key eases the box from its last painted height to the height it now lays out at. */
  readonly morphKey?: unknown;
  /** Keeps an inline height between resizes, as while a reply still types in. */
  readonly holding?: boolean;
  /** Grows the box from zero when it mounts, for content that just arrived. */
  readonly fromZero?: boolean;
}

interface HeightSpring {
  readonly ease: () => void;
  readonly enter: () => void;
  readonly track: (px: number) => void;
  readonly hold: (on: boolean) => void;
  readonly stop: () => void;
}

const createHeightSpring = (box: HTMLElement, still: boolean): HeightSpring => {
  const height = motionValue(box.getBoundingClientRect().height);
  let run: AnimationPlaybackControls | null = null;
  let unclip: ReturnType<typeof setTimeout> | null = null;
  let pinned = false;
  let holding = false;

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
    if (run === null && unclip === null && !holding) release();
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
    box.style.overflowY = "clip";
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
    const next = animate(height, to, spring.snappy);
    run = next;
    void next.then(() => {
      if (run !== next) return;
      run = null;
      settle();
    });
  };

  return {
    ease,
    enter: () => {
      if (!still) pin(0);
      ease();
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
 * instead of jumping. The box carries an inline height and clip only while it moves or holds.
 * Reduced motion skips the spring but clips the box briefly, so a layer that leaves fades inside.
 */
export function useMeasuredHeight(
  box: RefObject<HTMLElement | null>,
  { content, morphKey, holding = false, fromZero = false }: MeasuredHeightOptions = {},
) {
  const still = useReducedMotion() === true;
  const [enters] = useState(fromZero);
  const engine = useRef<HeightSpring | null>(null);
  const morphedKey = useRef(morphKey);

  useLayoutEffect(() => {
    const element = box.current;
    if (element === null) return;
    const heightSpring = createHeightSpring(element, still);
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
