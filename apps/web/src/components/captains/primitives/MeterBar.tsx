import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

const HIGH_PERCENT = 80;
const DANGER_PERCENT = 95;

export type MeterTone = "normal" | "high" | "danger";

const FILLS: Record<MeterTone, string> = {
  normal: "bg-fg-secondary",
  high: "bg-priority-high",
  danger: "bg-danger",
};

const clampPercent = (percent: number) =>
  Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0;

export const meterTone = (percent: number): MeterTone => {
  if (percent >= DANGER_PERCENT) return "danger";
  return percent >= HIGH_PERCENT ? "high" : "normal";
};

export function MeterBar({
  label,
  percent,
  valueText,
  leading,
  className,
}: {
  readonly label: string;
  readonly percent: number;
  readonly valueText?: string;
  readonly leading?: ReactNode;
  readonly className?: string;
}) {
  const value = clampPercent(percent);
  const text = valueText ?? `${Math.round(value)}% used`;
  const tone = meterTone(value);

  return (
    <div className={cn("flex min-w-0 flex-col gap-1.5", className)}>
      <div className="flex min-w-0 items-center gap-[0.4375rem] text-meta">
        {leading}
        <span className="min-w-0 flex-1 truncate text-fg-secondary">{label}</span>
        <span className="shrink-0 text-fg-muted tabular-nums">{text}</span>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={value}
        aria-valuetext={text}
        data-tone={tone}
        className="h-1 overflow-hidden rounded-full bg-track"
      >
        <div
          className={cn("h-full rounded-full", FILLS[tone])}
          style={{ transform: `translateX(${value - 100}%)` }}
        />
      </div>
    </div>
  );
}
