import { animate, useMotionValue, useReducedMotion } from "motion/react";
import { useLayoutEffect, useRef } from "react";
import { stepSlide } from "@/lib/motion.ts";

const GHOST_ATTRIBUTES = ["id", "role", "tabindex", "for", "name", "data-question-step"];

/** A copy of the step on screen, with nothing in it a query, a screen reader or Tab can reach. */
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
  ghost.style.opacity = "";
  ghost.style.transform = "";

  return ghost;
};

/**
 * The question card's step stays mounted across steps, so WebKit keeps the transcript's scroll
 * offset, and its prompt and options update in place. A copy of the step that left fades where it
 * sat while the live step slides in. Both run on motion values started in one layout effect, so
 * the handoff keeps its timing: never two questions' words at once and never dark.
 */
export function useQuestionStepFade(stepKey: number, direction: number) {
  const liveRef = useRef<HTMLDivElement | null>(null);
  const ghostHostRef = useRef<HTMLDivElement | null>(null);
  const snapshotRef = useRef<HTMLElement | null>(null);
  const shownKeyRef = useRef(stepKey);
  const still = useReducedMotion() === true;
  const opacity = useMotionValue(1);
  const x = useMotionValue(0);
  const ghostOpacity = useMotionValue(0);

  useLayoutEffect(() => {
    const live = liveRef.current;
    const host = ghostHostRef.current;
    const snapshot = snapshotRef.current;
    const changed = shownKeyRef.current !== stepKey;
    shownKeyRef.current = stepKey;
    snapshotRef.current = live === null ? null : ghostOf(live);
    if (!changed || live === null || host === null || snapshot === null) return;

    const from = opacity.get();
    host.replaceChildren(snapshot);
    // Motion writes values on its next frame; this commit's paint already needs them.
    host.style.opacity = String(from);
    live.style.opacity = "0";
    ghostOpacity.set(from);
    opacity.set(0);
    x.set(still ? 0 : stepSlide.x(direction));
    void animate(ghostOpacity, 0, stepSlide.leave).then(() => {
      if (host.firstChild === snapshot) snapshot.remove();
    });
    animate(opacity, 1, stepSlide.enter);
    animate(x, 0, stepSlide.enter);
  });

  return {
    liveRef,
    ghostHostRef,
    style: { opacity, x },
    ghostStyle: { opacity: ghostOpacity },
  };
}
