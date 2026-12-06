import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

const X_SHIFT = { start: "0%", middle: "-50%", end: "-100%" } as const;
const Y_SHIFT = { middle: "-50%", bottom: "-100%" } as const;

interface UsageChartLabelProps {
  readonly left: string;
  readonly top: string;
  readonly align: keyof typeof X_SHIFT;
  readonly valign: keyof typeof Y_SHIFT;
  readonly className?: string;
  readonly opacity?: number;
  readonly children: ReactNode;
}

// Axis text is HTML, not SVG, so it keeps a fixed pixel size while the SVG scales with the window.
export function UsageChartLabel({
  left,
  top,
  align,
  valign,
  className,
  opacity = 1,
  children,
}: UsageChartLabelProps) {
  const transform = `translate(${X_SHIFT[align]}, ${Y_SHIFT[valign]})`;

  return (
    <span
      aria-hidden="true"
      style={{ left, top, opacity, transform }}
      className={cn(
        "pointer-events-none absolute font-mono text-[11px] leading-none whitespace-nowrap tabular-nums transition-opacity duration-100",
        className,
      )}
    >
      {children}
    </span>
  );
}
