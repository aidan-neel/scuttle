import type { ProviderKind, UsageTimePoint } from "@scuttle/contracts";
import { type KeyboardEvent, useState } from "react";
import { cn } from "@/lib/utils";
import { axisTicks } from "./usageAxis.ts";
import { formatSessions } from "./usageFormat.ts";
import { METRIC_VIEW, segmentsOf, type UsageMetric, type UsageSegment } from "./usageMetric.ts";
import { UsageChartTooltip } from "./UsageChartTooltip.tsx";

const EVERY_LABEL_UP_TO = 8;
const SPARSE_LABELS = 6;

interface UsageChartProps {
  readonly label: string;
  readonly series: ReadonlyArray<UsageTimePoint>;
  readonly metric: UsageMetric;
  /** The provider the page is filtered to, or null for all of them. */
  readonly only: ProviderKind | null;
}

export function UsageChart({ label, series, metric, only }: UsageChartProps) {
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const view = METRIC_VIEW[metric];
  const { max, ticks } = axisTicks(Math.max(0, ...series.map(view.amountOf)));
  const lastIndex = series.length - 1;
  const active = activeIndex === null ? undefined : series[activeIndex];

  const moveWithKeys = (event: KeyboardEvent) => {
    const next = nextIndex(event.key, activeIndex ?? lastIndex, lastIndex);
    if (next === undefined) return;
    event.preventDefault();
    setActiveIndex(next);
  };

  return (
    <div className="relative pb-7 pl-12">
      <div
        role="slider"
        tabIndex={0}
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={lastIndex}
        aria-valuenow={activeIndex ?? lastIndex}
        aria-valuetext={describePoint(active ?? series[lastIndex], metric)}
        onKeyDown={moveWithKeys}
        onFocus={(event) => {
          if (event.currentTarget.matches(":focus-visible")) setActiveIndex(lastIndex);
        }}
        onBlur={() => setActiveIndex(null)}
        onPointerLeave={() => setActiveIndex(null)}
        className="relative flex h-44 rounded-chip outline-none focus-visible:shadow-focus"
      >
        {ticks.map((tick) => (
          <GridLine key={tick} label={view.formatTick(tick)} height={tick / max} />
        ))}
        {series.map((point, index) => (
          <div
            key={index}
            data-usage-column={point.bucket}
            onPointerEnter={() => setActiveIndex(index)}
            className="relative flex h-full min-w-0 flex-1 items-end justify-center"
          >
            <UsageBar
              segments={segmentsOf(point, metric, only)}
              height={view.amountOf(point) / max}
              dimmed={activeIndex !== null && activeIndex !== index}
            />
            {showsLabel(index, series.length) && (
              <span className="pointer-events-none absolute top-full left-1/2 mt-2.5 -translate-x-1/2 text-meta whitespace-nowrap text-fg-muted">
                {point.label}
              </span>
            )}
          </div>
        ))}
        {active !== undefined && activeIndex !== null && (
          <UsageChartTooltip
            point={active}
            metric={metric}
            only={only}
            place={(activeIndex + 0.5) / series.length}
          />
        )}
      </div>
    </div>
  );
}

function GridLine({ label, height }: { readonly label: string; readonly height: number }) {
  return (
    <span
      aria-hidden
      style={{
        bottom: `${height * 100}%`,
        backgroundColor: height === 0 ? "var(--chart-grid-base)" : "var(--chart-grid)",
      }}
      className="pointer-events-none absolute inset-x-0 h-px"
    >
      <span className="absolute top-1/2 right-full mr-3 -translate-y-1/2 text-meta whitespace-nowrap text-fg-muted tabular-nums">
        {label}
      </span>
    </span>
  );
}

function UsageBar({
  segments,
  height,
  dimmed,
}: {
  readonly segments: ReadonlyArray<UsageSegment>;
  readonly height: number;
  readonly dimmed: boolean;
}) {
  if (segments.length === 0) return null;

  return (
    <div
      style={{ height: `${height * 100}%` }}
      className={cn(
        "flex min-h-0.5 w-[calc(100%-2px)] max-w-6 flex-col-reverse gap-0.5 overflow-hidden rounded-t-[4px] transition-[height,opacity] duration-(--dur-hover) ease-out-quint motion-reduce:transition-none",
        dimmed && "opacity-45",
      )}
    >
      {segments.map((segment) => (
        <span
          key={segment.key}
          style={{ flexGrow: segment.amount, backgroundColor: segment.color }}
          className="min-h-px basis-0"
        />
      ))}
    </div>
  );
}

function nextIndex(key: string, current: number, last: number): number | null | undefined {
  switch (key) {
    case "ArrowLeft":
      return Math.max(0, current - 1);
    case "ArrowRight":
      return Math.min(last, current + 1);
    case "Home":
      return 0;
    case "End":
      return last;
    case "Escape":
      return null;
    default:
      return undefined;
  }
}

/** Counted back from the newest bar, so today always has its date. */
function showsLabel(index: number, count: number): boolean {
  if (count <= EVERY_LABEL_UP_TO) return true;
  return (count - 1 - index) % Math.ceil(count / SPARSE_LABELS) === 0;
}

function describePoint(point: UsageTimePoint | undefined, metric: UsageMetric): string {
  if (point === undefined) return "No usage";
  const { amountOf, format } = METRIC_VIEW[metric];
  const unit = metric === "tokens" ? " tokens" : "";
  return `${point.label}, ${format(amountOf(point))}${unit}, ${formatSessions(point.sessions)}`;
}
