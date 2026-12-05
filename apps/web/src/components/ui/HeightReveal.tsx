import { motion, useIsPresent } from "motion/react";
import type { ReactNode } from "react";
import { useHeightReveal } from "@/lib/motion.ts";
import { cn } from "@/lib/utils.ts";

/**
 * A box that `AnimatePresence` adds and removes, revealing its height as it comes and goes. It
 * reads its own presence, so it knows when it leaves: its controls go inert at once, and under
 * reduced motion its content fades where it sat while the layout takes its height back.
 */
export function HeightReveal({
  id,
  className,
  children,
}: {
  readonly id?: string | undefined;
  readonly className?: string | undefined;
  readonly children: ReactNode;
}) {
  const present = useIsPresent();
  const reveal = useHeightReveal();

  return (
    <motion.div
      id={id}
      data-leaving={present ? undefined : ""}
      inert={!present}
      {...reveal}
      className={cn("overflow-y-clip", className)}
    >
      {children}
    </motion.div>
  );
}
