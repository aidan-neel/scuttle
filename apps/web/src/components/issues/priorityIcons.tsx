import type { MynaIconsProps } from "@mynaui/icons-react";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils.ts";

type PriorityIconProps = Pick<MynaIconsProps, "className" | "role" | "aria-label" | "aria-hidden">;

const BARS = [
  { x: 1, y: 8, height: 5 },
  { x: 6, y: 5, height: 8 },
  { x: 11, y: 2, height: 11 },
] as const;

// Drawn on a 15px grid, the size every menu and card renders, so the bars land on whole pixels.
function PriorityGlyph({
  className,
  children,
  ...labelling
}: PriorityIconProps & { readonly children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 15 15"
      fill="currentColor"
      className={cn("shrink-0", className)}
      {...labelling}
    >
      {children}
    </svg>
  );
}

const signalBars = (filled: number) =>
  function SignalBars(props: PriorityIconProps) {
    return (
      <PriorityGlyph {...props}>
        {BARS.map(({ x, y, height }, index) => (
          <rect
            key={x}
            x={x}
            y={y}
            width={3}
            height={height}
            rx={1}
            opacity={index < filled ? undefined : 0.3}
          />
        ))}
      </PriorityGlyph>
    );
  };

export const HighPriorityIcon = signalBars(3);
export const NormalPriorityIcon = signalBars(2);
export const LowPriorityIcon = signalBars(1);

export function UrgentPriorityIcon(props: PriorityIconProps) {
  return (
    <PriorityGlyph {...props}>
      <path
        fillRule="evenodd"
        d="M4.5 1h6A3.5 3.5 0 0 1 14 4.5v6a3.5 3.5 0 0 1-3.5 3.5h-6A3.5 3.5 0 0 1 1 10.5v-6A3.5 3.5 0 0 1 4.5 1Zm2.1 3.4.2 3.9a.7.7 0 0 0 1.4 0l.2-3.9a.9.9 0 0 0-1.8 0ZM7.5 9.9a1 1 0 1 0 0 2 1 1 0 0 0 0-2Z"
      />
    </PriorityGlyph>
  );
}

export function NoPriorityIcon(props: PriorityIconProps) {
  return (
    <PriorityGlyph {...props}>
      {BARS.map(({ x }) => (
        <rect key={x} x={x} y={6.5} width={3} height={2} rx={0.75} />
      ))}
    </PriorityGlyph>
  );
}
