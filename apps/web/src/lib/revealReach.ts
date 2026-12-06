import { cancelFrame, frame } from "motion/react";

/** How long a fade waits for a reveal to reach its box before it plays anyway. */
const REVEAL_WAIT_MS = 1500;

/** How much of a box a reveal uncovers before its fade starts: about half a line of text. */
const REACH_PX = 12;

export const scrollerOf = (node: HTMLElement): HTMLElement | null => {
  for (let up = node.parentElement; up !== null; up = up.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(up).overflowY)) return up;
  }
  return null;
};

/** The lowest edge that the boxes between `element` and `until` let it show down to. */
export const clipBottom = (element: HTMLElement, until: HTMLElement | null) => {
  let bottom = Number.POSITIVE_INFINITY;
  for (let box = element.parentElement; box !== null && box !== until; box = box.parentElement) {
    if (getComputedStyle(box).overflowY === "visible") continue;
    bottom = Math.min(bottom, box.getBoundingClientRect().bottom);
  }

  return bottom;
};

/**
 * Whether the boxes still opening around `element`, and its scroll view, show enough of it that a
 * fade starting now plays where it can be seen. A box with nothing laid out in it yet, such as a
 * reply before its first words type in, isn't reached.
 */
export const revealReached = (element: HTMLElement) => {
  const { top, height } = element.getBoundingClientRect();
  if (height <= 0) return false;
  const until = scrollerOf(element)?.parentElement ?? null;

  return clipBottom(element, until) - top >= Math.min(REACH_PX, height);
};

/**
 * Runs `then` on the first frame a reveal shows the element, so a box that an opening turn or a
 * following scroll uncovers late never appears already at full opacity. Returns a cancel.
 */
export const afterReveal = (element: () => HTMLElement | null, then: () => void) => {
  const giveUpAt = performance.now() + REVEAL_WAIT_MS;
  const check = () => {
    const target = element();
    if (target !== null && !revealReached(target) && performance.now() < giveUpAt) {
      frame.read(check);
      return;
    }
    then();
  };
  check();

  return () => cancelFrame(check);
};
