import { AnimatePresence, motion } from "motion/react";
import { crossfade } from "@/lib/motion.ts";
import { isSoftwareRenderer } from "@/lib/renderMode.ts";
import { cn } from "@/lib/utils.ts";

const FADE = { initial: { opacity: 0 }, animate: { opacity: 1 }, exit: { opacity: 0 } } as const;

/**
 * Marks the end of a turn the model is still working on, quiet enough to read past. It paints in
 * the room under the turn and takes none of its own, so it only fades as it comes and goes and the
 * turn and every row below it hold still. Its 40px fit the transcript's bottom padding, so it
 * never stretches the scroll range either.
 */
export function ActiveTurnSkeleton({ shown }: { readonly shown: boolean }) {
  return (
    <div className="relative h-0">
      <AnimatePresence>
        {shown && (
          <motion.div
            key="active-skeleton"
            {...FADE}
            transition={crossfade}
            className="pointer-events-none absolute inset-x-0 top-0"
          >
            <div
              aria-hidden="true"
              data-active-skeleton=""
              className={cn(
                "flex flex-col gap-2 pt-3 opacity-60",
                !isSoftwareRenderer() && "animate-breathe motion-reduce:animate-none",
              )}
            >
              <span className="h-2.5 w-44 rounded-full bg-fg/[0.04]" />
              <span className="h-2.5 w-28 rounded-full bg-fg/[0.04]" />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
