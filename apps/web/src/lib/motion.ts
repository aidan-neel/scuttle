import { type Transition, useReducedMotion } from "motion/react";

export const easeOut = [0.23, 1, 0.32, 1] as const;

export const spring = {
  snappy: { type: "spring", visualDuration: 0.15, bounce: 0 },
  smooth: { type: "spring", visualDuration: 0.24, bounce: 0.08 },
  gentle: { type: "spring", visualDuration: 0.38, bounce: 0.12 },
  layout: { type: "spring", stiffness: 560, damping: 42 },
  sidebar: { type: "spring", visualDuration: 0.16, bounce: 0, restDelta: 0.002, restSpeed: 0.05 },
} as const satisfies Record<string, Transition>;

const SETTLE_SECONDS_PER_PX = 0.00115;
const SETTLE_MAX_SECONDS = 0.5;

/**
 * A height that travels `travelPx` settles with `spring.snappy` when it is short. A longer one
 * takes longer, so its fastest frame stays near 28px instead of yanking the layout below it.
 */
export const settleSpring = (travelPx: number) =>
  ({
    ...spring.snappy,
    visualDuration: Math.min(
      SETTLE_MAX_SECONDS,
      Math.max(spring.snappy.visualDuration, Math.abs(travelPx) * SETTLE_SECONDS_PER_PX),
    ),
  }) as const satisfies Transition;

const swapIn = { duration: 0.2, ease: easeOut } as const;
const swapOut = { duration: 0.1, ease: easeOut } as const;

export const textSwap = {
  initial: { opacity: 0, y: 6, filter: "blur(2px)" },
  animate: { opacity: 1, y: 0, filter: "blur(0px)" },
  exit: { opacity: 0, y: -6, filter: "blur(2px)", transition: swapOut },
  transition: swapIn,
} as const;

/** The reduced-motion `textSwap`: MotionConfig drops the shift but not the blur. */
export const fadeSwap = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0, transition: swapOut },
  transition: swapIn,
} as const;

export const heightReveal = {
  initial: { height: 0, opacity: 0 },
  animate: { height: "auto", opacity: 1 },
  exit: { height: 0, opacity: 0 },
  transition: spring.snappy,
} as const;

/** A quick fade for one layer handing over to another in the same place. */
export const crossfade = { duration: 0.15, ease: easeOut } as const;

/**
 * The reduced-motion `heightReveal`: the height lands in one layout pass and only opacity eases,
 * so whatever sits below moves once. A leaving box fades out first, then gives its height back.
 */
export const reducedHeightReveal = {
  initial: { height: 0, opacity: 0 },
  animate: { height: "auto", opacity: 1 },
  exit: {
    height: 0,
    opacity: 0,
    transition: { ...swapOut, height: { duration: 0, delay: swapOut.duration } },
  },
  transition: { ...crossfade, height: { duration: 0 } },
} as const;

export const useHeightReveal = () =>
  useReducedMotion() === true ? reducedHeightReveal : heightReveal;

/** A digit rolling to its next value. */
export const digitTick = { duration: 0.22, ease: easeOut } as const;

/** How long reduced motion still clips a box that changed height, so a leaving layer fades inside it. */
export const reducedMotionClipMs = 160;

/** Steps that slide in from the side they come from. `custom` is +1 forward, -1 back. */
export const stepSlide = {
  variants: {
    enter: (direction: number) => ({ opacity: 0, x: 12 * direction }),
    shown: { opacity: 1, x: 0 },
    leave: (direction: number) => ({ opacity: 0, x: -12 * direction }),
  },
  initial: "enter",
  animate: "shown",
  exit: "leave",
  transition: crossfade,
} as const;
