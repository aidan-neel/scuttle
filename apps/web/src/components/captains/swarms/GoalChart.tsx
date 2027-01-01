import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import {
  type ChartPoint,
  firstLabelSide,
  formatMetric,
  formatTick,
  type GoalRun,
  gridTicks,
  runTicks,
} from "./goalChartModel.ts";

const HEIGHT = 218;
const DEFAULT_WIDTH = 544;
const TOP = 12;
const BOTTOM = 192;
const POINT_INSET = 8;
const LABEL_GAP = 16;
const TOOLTIP_HALF = 88;
const CHAR_PX = 7.2;

interface GoalChartProps {
  readonly label: string;
  readonly runs: ReadonlyArray<GoalRun>;
  readonly unit: string | null;
  readonly target: number | null;
}

const layout = (
  { runs, unit, target }: Omit<GoalChartProps, "label">,
  width: number,
  latest: GoalRun | undefined,
) => {
  const ticks = gridTicks([
    ...runs.map(({ value }) => value),
    ...(target === null ? [] : [target]),
  ]);
  const low = ticks[0] ?? 0;
  const high = ticks.at(-1) ?? 1;
  const latestText = latest === undefined ? "" : formatMetric(latest.value, unit);
  const left = Math.max(34, Math.max(...ticks.map((tick) => formatTick(tick).length)) * 6.5 + 14);
  const right = width - Math.max(62, latestText.length * CHAR_PX + 12);
  const y = (value: number) => BOTTOM - ((value - low) / (high - low || 1)) * (BOTTOM - TOP);
  const span = right - left - POINT_INSET * 2;
  const points = runs.map<ChartPoint>((run, index) => ({
    ...run,
    x: left + POINT_INSET + (runs.length === 1 ? span : (span * index) / (runs.length - 1)),
    y: y(run.value),
  }));
  return { ticks, left, right, y, points, latestText };
};

const describe = ({ number, label, value, kept }: GoalRun, unit: string | null) =>
  [`Run ${number}`, label, formatMetric(value, unit), kept ? "Kept" : "Reverted"]
    .filter((part) => part !== null)
    .join(", ");

const nextIndex = (key: string, index: number | null, count: number): number | null => {
  if (key === "ArrowLeft") return index === null ? count - 1 : Math.max(0, index - 1);
  if (key === "ArrowRight") return index === null ? count - 1 : Math.min(count - 1, index + 1);
  if (key === "Home") return 0;
  return key === "End" ? count - 1 : null;
};

export function GoalChart({ label, runs, unit, target }: GoalChartProps) {
  const frameRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  const [active, setActive] = useState<number | null>(null);

  useEffect(() => {
    const frame = frameRef.current;
    if (frame === null) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry !== undefined && entry.contentRect.width > 0) setWidth(entry.contentRect.width);
    });
    observer.observe(frame);
    return () => observer.disconnect();
  }, []);

  const latest = runs.findLast(({ kept }) => kept);
  const { ticks, left, right, y, points, latestText } = layout(
    { runs, unit, target },
    width,
    latest,
  );
  const first = points[0];
  const latestPoint = points.find(({ id }) => id === latest?.id);
  const firstText = first === undefined ? "" : formatMetric(first.value, unit);
  const firstSide = firstLabelSide(points, firstText.length * 6.6);
  const activePoint = active === null ? undefined : points[active];
  const spoken = activePoint ?? points.at(-1);

  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const x = event.clientX - event.currentTarget.getBoundingClientRect().left;
    const gaps = points.map((point) => Math.abs(point.x - x));
    setActive(gaps.indexOf(Math.min(...gaps)));
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && active !== null) {
      event.stopPropagation();
      setActive(null);
      return;
    }
    const next = nextIndex(event.key, active, points.length);
    if (next === null) return;
    event.preventDefault();
    setActive(next);
  };

  const targetY = target === null ? null : y(target);
  const latestLabelY = (point: ChartPoint) => {
    if (targetY === null || Math.abs(point.y - targetY) >= LABEL_GAP) return point.y;
    return point.y <= targetY ? targetY - LABEL_GAP : targetY + LABEL_GAP;
  };

  return (
    <div
      ref={frameRef}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-orientation="horizontal"
      aria-valuemin={1}
      aria-valuemax={points.length}
      aria-valuenow={spoken?.number ?? 1}
      aria-valuetext={spoken === undefined ? "" : describe(spoken, unit)}
      onPointerMove={onPointerMove}
      onPointerDown={onPointerMove}
      onPointerLeave={() => setActive(null)}
      onKeyDown={onKeyDown}
      onBlur={() => setActive(null)}
      className="relative w-full shrink-0 rounded-control outline-none focus-visible:shadow-focus"
    >
      <svg
        aria-hidden
        viewBox={`0 0 ${width} ${HEIGHT}`}
        height={HEIGHT}
        className="block w-full overflow-visible tabular-nums"
      >
        {ticks.map((tick, index) => (
          <g key={tick}>
            {tick !== target && (
              <line
                x1={left}
                x2={right}
                y1={y(tick)}
                y2={y(tick)}
                stroke={index === 0 ? "var(--chart-grid-base)" : "var(--chart-grid)"}
              />
            )}
            <text
              x={left - 8}
              y={y(tick) + 4}
              textAnchor="end"
              className="fill-fg-faint text-[11px]"
            >
              {formatTick(tick)}
            </text>
          </g>
        ))}
        {runTicks(points, 36).map((point) => (
          <text
            key={point.id}
            x={point.x}
            y={BOTTOM + 20}
            textAnchor="middle"
            className="fill-fg-faint text-[11px]"
          >
            {point.number === 1 ? "Run 1" : point.number}
          </text>
        ))}
        {targetY !== null && (
          <>
            <line
              data-chart="target"
              x1={left}
              x2={right}
              y1={targetY}
              y2={targetY}
              strokeDasharray="4 4"
              strokeWidth="1.25"
              className="stroke-fg-secondary"
            />
            <text x={right + 6} y={targetY + 4} className="fill-fg-secondary text-[12px]">
              Target
            </text>
          </>
        )}
        {activePoint !== undefined && (
          <line
            data-chart="crosshair"
            x1={activePoint.x}
            x2={activePoint.x}
            y1={TOP}
            y2={BOTTOM}
            className="stroke-edge-strong"
          />
        )}
        <polyline
          points={points
            .filter(({ kept }) => kept)
            .map((point) => `${point.x},${point.y}`)
            .join(" ")}
          fill="none"
          strokeWidth="2"
          strokeLinejoin="round"
          strokeLinecap="round"
          className="stroke-chart"
        />
        {points.map((point, index) => (
          <RunDot
            key={point.id}
            point={point}
            latest={point.id === latest?.id}
            active={index === active}
          />
        ))}
        {first !== undefined && firstSide !== null && (
          <text
            x={first.x + 10}
            y={firstSide === "above" ? first.y - 4 : first.y + 17}
            className="fill-fg-secondary text-[12px]"
          >
            {firstText}
          </text>
        )}
        {latestPoint !== undefined && (
          <text
            x={right + 6}
            y={latestLabelY(latestPoint) + 4}
            className="fill-fg text-[13px] font-semibold"
          >
            {latestText}
          </text>
        )}
      </svg>
      {activePoint !== undefined && <RunTooltip point={activePoint} unit={unit} width={width} />}
    </div>
  );
}

function RunDot({
  point,
  latest,
  active,
}: {
  readonly point: ChartPoint;
  readonly latest: boolean;
  readonly active: boolean;
}) {
  if (!point.kept) {
    return (
      <circle
        data-run="reverted"
        cx={point.x}
        cy={point.y}
        r={active ? 5 : 4}
        strokeWidth="1.5"
        className="fill-canvas stroke-fg-faint"
      />
    );
  }
  return (
    <circle
      data-run={latest ? "latest" : "kept"}
      cx={point.x}
      cy={point.y}
      r={(latest ? 6 : 5) + (active ? 1 : 0)}
      strokeWidth="2"
      className="fill-chart stroke-canvas"
    />
  );
}

function RunTooltip({
  point,
  unit,
  width,
}: {
  readonly point: ChartPoint;
  readonly unit: string | null;
  readonly width: number;
}) {
  const below = point.y < 76;
  return (
    <div
      aria-hidden
      data-chart="tooltip"
      style={{
        left: Math.min(
          Math.max(point.x, TOOLTIP_HALF),
          Math.max(width - TOOLTIP_HALF, TOOLTIP_HALF),
        ),
        top: below ? point.y + 14 : point.y - 14,
      }}
      className={`pointer-events-none absolute z-10 flex w-max max-w-44 -translate-x-1/2 flex-col gap-0.5 rounded-option border border-edge bg-menu px-2.5 py-2 shadow-popover ${below ? "" : "-translate-y-full"}`}
    >
      <span className="text-label font-semibold text-fg tabular-nums">
        {formatMetric(point.value, unit)}
      </span>
      {point.label !== null && (
        <span className="line-clamp-2 text-meta text-fg-secondary">{point.label}</span>
      )}
      <span className="text-meta text-fg-muted tabular-nums">
        Run {point.number}
        {!point.kept && ", reverted"}
      </span>
    </div>
  );
}
