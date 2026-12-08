import { type Transition, useReducedMotion } from "motion/react";

export const easeOut = [0.23, 1, 0.32, 1] as const;

export const REDUCED_MOTION_QUERY = "(prefers-reduced-motion: reduce)";

let reducedMotion: {
  readonly matchMedia: typeof window.matchMedia;
  readonly query: MediaQueryList;
} | null = null;

/**
 * For motion written by hand, outside motion/react's `MotionConfig`. Scroll follows ask every
 * frame, so it keeps one live query and makes a new one only when `window.matchMedia` is replaced.
 */
export const prefersSmooth = () => {
  if (reducedMotion?.matchMedia !== window.matchMedia) {
    reducedMotion = {
      matchMedia: window.matchMedia,
      query: window.matchMedia(REDUCED_MOTION_QUERY),
    };
  }

  return !reducedMotion.query.matches;
};

export const spring = {
  snappy: { type: "spring", visualDuration: 0.15, bounce: 0 },
  smooth: { type: "spring", visualDuration: 0.24, bounce: 0.08 },
  gentle: { type: "spring", visualDuration: 0.38, bounce: 0.12 },
  layout: { type: "spring", stiffness: 560, damping: 42 },
  sidebar: { type: "spring", visualDuration: 0.26, bounce: 0, restDelta: 0.002, restSpeed: 0.05 },
  /**
   * The crew rail slides its full width while the column beside it glides along, so its fastest
   * frame stays near 26px and a long frame never steps either past 40px.
   */
  rail: { type: "spring", visualDuration: 0.32, bounce: 0, restDelta: 0.002, restSpeed: 0.05 },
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

const TRAVEL_SECONDS_PER_PX = 0.0016;
const TRAVEL_MIN_SECONDS = 0.2;
const TRAVEL_MAX_SECONDS = 1;

/**
 * A card that opens or closes moves everything below it. A tween ends on time, where a spring
 * would creep the last few pixels for a third of a second after the card already looks gone. Its
 * fastest 60Hz frame stays under 20px, so even two painted together stay under 40px.
 */
export const cardTravel = (travelPx: number) =>
  ({
    duration: Math.min(
      TRAVEL_MAX_SECONDS,
      Math.max(TRAVEL_MIN_SECONDS, Math.abs(travelPx) * TRAVEL_SECONDS_PER_PX),
    ),
    ease: [0.45, 0, 0.55, 1],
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
 * A leaving layer that fades over one arriving with `crossfade`. It holds for two frames, so an
 * arrival a frame late still finds it lit, then fades evenly, so the two never both sit under half
 * opacity at once.
 */
export const fadeAway = { duration: 0.12, ease: "linear", delay: 0.034 } as const;

/**
 * The reduced-motion `heightReveal`: height never animates, only opacity eases. A box lands at its
 * full height in the commit that mounts it, so whatever else changes in that commit moves once,
 * and a leaving box fades where it sits, holding its height until it is removed, so nothing moves
 * into a place it still paints. With no height to animate it never clips, so shadows and focus
 * rings at its edges show.
 */
export const reducedHeightReveal = {
  initial: { opacity: 0 },
  animate: { opacity: 1 },
  exit: { opacity: 0, transition: fadeAway },
  transition: crossfade,
  style: { overflow: "visible" },
} as const;

/** The reveal for a box that `AnimatePresence` adds and removes. */
export const useHeightReveal = () =>
  useReducedMotion() === true ? reducedHeightReveal : heightReveal;

/** A digit rolling to its next value. */
export const digitTick = { duration: 0.22, ease: easeOut } as const;

/** How long reduced motion still clips a box that changed height, so a leaving layer fades inside it. */
export const reducedMotionClipMs = 160;

/** When a leaving `swapOut` layer is under 10% opacity but not yet under 5%. */
const swapHandoffSeconds = 0.038;

/**
 * Steps that slide in from the side they come from: `x(direction)` is where a step enters from,
 * with direction +1 forward and -1 back, and a leaving step slides the other way. The new step
 * starts as the old one all but fades out, so two steps' words never show over each other and
 * the place never goes blank. Both must start on the same frame for that handoff to hold.
 */
export const stepSlide = {
  x: (direction: number) => 12 * direction,
  enter: { ...crossfade, delay: swapHandoffSeconds },
  leave: swapOut,
} as const;
