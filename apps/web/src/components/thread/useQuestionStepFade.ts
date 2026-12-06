import { animate, useMotionValue, useReducedMotion } from "motion/react";
import { useLayoutEffect, useRef } from "react";
import { stepSlide } from "@/lib/motion.ts";

const GHOST_ATTRIBUTES = ["id", "role", "tabindex", "for", "name"];

/** A copy of the step that left, with nothing in it a query, a screen reader or Tab can reach. */
const ghostOf = (live: HTMLElement): HTMLElement | null => {
  const ghost = live.cloneNode(true);
  if (!(ghost instanceof HTMLElement)) return null;
  for (const element of [ghost, ...ghost.querySelectorAll<HTMLElement>("*")]) {
    for (const attribute of Array.from(element.attributes)) {
      if (GHOST_ATTRIBUTES.includes(attribute.name) || attribute.name.startsWith("aria-")) {
        element.removeAttribute(attribute.name);
      }
    }
  }
  ghost.inert = true;
  ghost.setAttribute("aria-hidden", "true");
  ghost.style.position = "absolute";
  ghost.style.inset = "0 0 auto 0";
  ghost.style.pointerEvents = "none";

  return ghost;
};

/**
 * The question card's step stays mounted across steps, so WebKit keeps the transcript's scroll
 * offset, and its prompt and options update in place. A copy of the step that left fades out over
 * it while the live step fades in, both started from one layout effect on the same clock, so the
 * handoff never shows two questions' words at once and never goes dark.
 */
export function useQuestionStepFade(stepKey: number, direction: number) {
  const liveRef = useRef<HTMLDivElement | null>(null);
  const ghostHostRef = useRef<HTMLDivElement | null>(null);
  const snapshotRef = useRef<HTMLElement | null>(null);
  const shownKeyRef = useRef(stepKey);
  const still = useReducedMotion() === true;
  const opacity = useMotionValue(1);
  const x = useMotionValue(0);

  useLayoutEffect(() => {
    const live = liveRef.current;
    const host = ghostHostRef.current;
    const snapshot = snapshotRef.current;
    const changed = shownKeyRef.current !== stepKey;
    shownKeyRef.current = stepKey;
    snapshotRef.current = live === null ? null : ghostOf(live);
    if (!changed || live === null || host === null || snapshot === null) return;

    snapshot.style.opacity = String(opacity.get());
    host.append(snapshot);
    opacity.set(0);
    x.set(still ? 0 : stepSlide.x(direction));
    const leaving = animate(
      snapshot,
      { opacity: 0, x: still ? 0 : -stepSlide.x(direction) },
      stepSlide.leave,
    );
    void leaving.then(() => snapshot.remove());
    animate(opacity, 1, stepSlide.enter);
    animate(x, 0, stepSlide.enter);
  });

  return { liveRef, ghostHostRef, style: { opacity, x } };
}
