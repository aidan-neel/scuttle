import {
  animate,
  type MotionValue,
  useMotionValue,
  usePresence,
  useReducedMotion,
} from "motion/react";
import { useEffect } from "react";
import { spring } from "@/lib/motion.ts";
import { isSoftwareRenderer } from "@/lib/renderMode.ts";

/**
 * Runs a side pane from 0, away, to 1, at rest, as it mounts, and back before it unmounts.
 * `instant` lands it in one frame, as do reduced motion and software rendering.
 */
export function usePaneSlide(instant: boolean): {
  readonly present: boolean;
  readonly shown: MotionValue<number>;
} {
  const still = useReducedMotion() === true || isSoftwareRenderer() || instant;
  const [present, safeToRemove] = usePresence();
  const shown = useMotionValue(still ? 1 : 0);

  useEffect(() => {
    let interrupted = false;
    const slide = animate(shown, present ? 1 : 0, still ? { duration: 0 } : spring.rail);
    if (!present) {
      void slide.then(() => {
        if (!interrupted) safeToRemove();
      });
    }

    return () => {
      interrupted = true;
      slide.stop();
    };
  }, [present, safeToRemove, shown, still]);

  return { present, shown };
}
