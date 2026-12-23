import type { ProviderKind, UsageTimePoint } from "@scuttle/contracts";
import { formatSessions } from "./usageFormat.ts";
import { METRIC_VIEW, OTHER_METRIC, segmentsOf, type UsageMetric } from "./usageMetric.ts";

const GAP = "1.25rem";

interface UsageChartTooltipProps {
  readonly point: UsageTimePoint;
  readonly metric: UsageMetric;
  readonly only: ProviderKind | null;
  /** Where the bar sits across the plot, from 0 to 1. */
  readonly place: number;
}

export function UsageChartTooltip({ point, metric, only, place }: UsageChartTooltipProps) {
  const { amountOf, format } = METRIC_VIEW[metric];
  const other = METRIC_VIEW[OTHER_METRIC[metric]];
  const segments = segmentsOf(point, metric, only).toReversed();
  const side =
    place < 0.5
      ? { left: `calc(${place * 100}% + ${GAP})` }
      : { right: `calc(${(1 - place) * 100}% + ${GAP})` };

  return (
    <div
      aria-hidden
      style={side}
      className="pointer-events-none absolute top-0 z-10 w-max min-w-44 rounded-row bg-menu px-3 py-2.5 text-label shadow-menu"
    >
      <p className="text-fg-muted">{point.label}</p>
      <p className="mt-0.5 text-title font-medium text-fg">
        {format(amountOf(point))}
        {metric === "tokens" && " tokens"}
      </p>

      {segments.length > 1 && (
        <ul className="mt-2 flex flex-col gap-1">
          {segments.map((segment) => (
            <li key={segment.key} className="flex items-center gap-2">
              <span
                style={{ backgroundColor: segment.color }}
                className="h-0.5 w-2.5 shrink-0 rounded-full"
              />
              <span className="flex-1 pr-4 text-fg-secondary">{segment.label}</span>
              <span className="font-medium text-fg tabular-nums">{format(segment.amount)}</span>
            </li>
          ))}
        </ul>
      )}

      <p className="mt-2 flex justify-between gap-4 text-fg-muted tabular-nums">
        <span>
          {other.format(other.amountOf(point))}
          {metric === "cost" && " tokens"}
        </span>
        <span>{formatSessions(point.sessions)}</span>
      </p>
    </div>
  );
}
