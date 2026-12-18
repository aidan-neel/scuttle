import { motion, type MotionValue } from "motion/react";
import type { ReactNode } from "react";

export function SheetPanel({
  panelX,
  contentOpacity,
  header,
  children,
}: {
  readonly panelX: MotionValue<string | 0>;
  readonly contentOpacity: MotionValue<number>;
  readonly header: ReactNode;
  readonly children: ReactNode;
}) {
  return (
    <motion.div
      style={{ x: panelX }}
      className="pointer-events-auto flex h-full flex-col bg-canvas @min-[46rem]/board:border-l @min-[46rem]/board:border-line"
    >
      <motion.div style={{ opacity: contentOpacity }} className="flex min-h-0 flex-1 flex-col">
        <header className="desktop-drag flex h-11 shrink-0 items-center gap-1 border-b border-line pr-[calc(0.5rem+var(--desktop-controls-inset))] pl-5">
          {header}
        </header>
        {children}
      </motion.div>
    </motion.div>
  );
}
