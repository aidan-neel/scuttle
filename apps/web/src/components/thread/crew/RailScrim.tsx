import { motion, useIsPresent, useReducedMotion } from "motion/react";
import { crossfade, spring } from "@/lib/motion.ts";
import { cn } from "@/lib/utils.ts";
import { useCloseCrewRail } from "./railFocus.ts";

const DIM = 0.5;

/**
 * Dims the transcript under a rail that floats over it, and closes the rail on a click. It
 * stops where the rail does, above the composer dock, so the composer stays usable.
 */
export function RailScrim() {
  const close = useCloseCrewRail();
  const present = useIsPresent();
  const still = useReducedMotion() === true;

  return (
    <motion.div
      aria-hidden="true"
      data-crew-rail-scrim=""
      initial={{ opacity: 0 }}
      animate={{ opacity: DIM }}
      exit={{ opacity: 0 }}
      transition={still ? crossfade : spring.sidebar}
      onClick={close}
      className={cn(
        "absolute inset-x-0 top-0 bottom-(--rail-bottom) z-10 bg-(--scrim-bg)",
        !present && "pointer-events-none",
      )}
    />
  );
}
