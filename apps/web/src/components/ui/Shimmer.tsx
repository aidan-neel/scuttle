import { useReducedMotion } from "motion/react";
import type { ReactNode } from "react";
import { isSoftwareRenderer } from "@/lib/renderMode.ts";
import { cn } from "@/lib/utils.ts";

/**
 * Sweeps one sheen across a live label. The sheen is a canvas-coloured veil sliding on
 * `transform`, so the label never repaints while it plays; it stops once `active` drops.
 */
export function Shimmer({
  active,
  className,
  children,
}: {
  readonly active: boolean;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const reduced = useReducedMotion() === true;
  const on = active && !reduced && !isSoftwareRenderer();

  return (
    <span
      data-shimmer={on ? "" : undefined}
      className={cn("relative inline-flex items-center", className)}
    >
      {children}
    </span>
  );
}
