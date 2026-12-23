import { Check as CheckIcon } from "@mynaui/icons-react";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Icon } from "@/components/ui/Icon.tsx";
import { cn } from "@/lib/utils";

const RADIUS = 8;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

const ARC = { cx: 10, cy: 10, r: RADIUS, fill: "none", strokeWidth: 2.3 } as const;

export type ContextRingState = "idle" | "past-budget" | "compacting" | "saved";

/** The share of the compact budget in use, drawn as an arc. */
export function ContextRing({
  percent,
  state,
}: {
  readonly percent: number;
  readonly state: ContextRingState;
}) {
  if (state === "compacting") {
    return (
      <DotSpinner
        variant="working"
        label="Compacting context"
        className="size-3.5 text-fg-secondary"
      />
    );
  }

  const saved = state === "saved";
  return (
    <>
      <Icon
        icon={CheckIcon}
        className={cn(
          "absolute size-3.5 text-success transition-[opacity,scale] duration-200 ease-out-quint",
          saved ? "scale-100 opacity-100" : "scale-50 opacity-0",
        )}
      />
      <svg
        viewBox="0 0 20 20"
        aria-hidden
        className={cn(
          "size-4 -rotate-90 transition-[opacity,scale] duration-200 ease-out-quint",
          saved && "scale-75 opacity-0",
        )}
      >
        <circle {...ARC} className="stroke-edge-strong" />
        <circle
          {...ARC}
          strokeLinecap="round"
          strokeDasharray={CIRCUMFERENCE}
          strokeDashoffset={CIRCUMFERENCE * (1 - percent / 100)}
          className={cn(
            "transition-[stroke-dashoffset] duration-300 ease-out",
            state === "past-budget" ? "stroke-warning" : "stroke-fg-muted",
          )}
        />
      </svg>
    </>
  );
}
