import type { GoalDirection, GoalMetricPoint } from "@scuttle/contracts";

export interface GoalRun {
  readonly id: string;
  readonly number: number;
  readonly label: string | null;
  readonly value: number;
  readonly kept: boolean;
}

export interface ChartPoint extends GoalRun {
  readonly x: number;
  readonly y: number;
}

const GRID_STEPS = 4;
const NICE_STEPS = [1, 2, 2.5, 5, 10];
const FLAT_RANGE = 0.25;

/** Points don't record whether a change was kept, so a run counts as kept when it beat the best. */
export const goalRuns = (
  points: ReadonlyArray<GoalMetricPoint>,
  direction: GoalDirection | null,
): ReadonlyArray<GoalRun> => {
  let best: number | null = null;
  return points
    .toSorted((a, b) => Date.parse(a.recordedAt) - Date.parse(b.recordedAt))
    .map(({ id, label, value }, index) => {
      const kept =
        best === null ||
        direction === null ||
        (direction === "lower" ? value < best : value > best);
      if (kept) best = value;
      return { id, number: index + 1, label, value, kept };
    });
};

export const formatMetric = (value: number, unit: string | null): string => {
  const number = value.toLocaleString("en-US", { maximumFractionDigits: 2 });
  if (unit === null || unit === "") return number;
  if (unit === "$") return `$${number}`;
  return unit === "%" ? `${number}%` : `${number} ${unit}`;
};

export const goalDelta = (
  runs: ReadonlyArray<GoalRun>,
): { readonly text: string; readonly direction: GoalDirection } | null => {
  const first = runs[0];
  const last = runs.findLast(({ kept }) => kept);
  if (first === undefined || last === undefined || first.value === 0) return null;
  const change = (last.value - first.value) / Math.abs(first.value);
  const percent = Math.round(Math.abs(change) * 100);
  if (percent === 0) return null;
  const direction = change < 0 ? "lower" : "higher";
  return { text: `${percent}% ${direction}`, direction };
};

/** Five round gridlines around every value. Starts at zero unless the values barely move. */
export const gridTicks = (values: ReadonlyArray<number>): ReadonlyArray<number> => {
  const max = Math.max(...values, 0);
  const min = Math.min(...values);
  const flat = min > 0 && max - min < max * FLAT_RANGE;
  const low = flat ? min : Math.min(min, 0);
  const raw = Math.max(max - low, max * 0.01) / GRID_STEPS || 1 / GRID_STEPS;
  const power = 10 ** Math.floor(Math.log10(raw));
  for (const scale of [power, power * 10]) {
    for (const nice of NICE_STEPS) {
      const step = nice * scale;
      const base = Math.floor(low / step + 1e-9);
      if ((base + GRID_STEPS) * step >= max - step * 1e-9) {
        return Array.from({ length: GRID_STEPS + 1 }, (_, index) =>
          Number(((base + index) * step).toPrecision(12)),
        );
      }
    }
  }
  return [low, max];
};

export const formatTick = (value: number) =>
  Math.abs(value) >= 10_000
    ? value.toLocaleString("en-US", { notation: "compact", maximumFractionDigits: 1 })
    : value.toLocaleString("en-US", { maximumFractionDigits: 4 });

/** The runs named under the axis: the first, the last and a few between that don't crowd them. */
export const runTicks = (
  points: ReadonlyArray<ChartPoint>,
  minGap: number,
): ReadonlyArray<ChartPoint> => {
  const first = points[0];
  const last = points.at(-1);
  if (first === undefined || last === undefined) return [];
  const every = Math.max(1, Math.round(points.length / 3));
  const between = points.filter(
    ({ number, x }) =>
      number % every === 0 && x - first.x >= minGap && last.x - x >= minGap && number !== 1,
  );
  return first === last ? [first] : [first, ...between, last];
};

/** Above the first point, or below it, whichever is clear of the line and the dots. */
export const firstLabelSide = (
  points: ReadonlyArray<ChartPoint>,
  width: number,
): "above" | "below" | null => {
  const [first, ...rest] = points;
  if (first === undefined || rest.length === 0) return null;
  const left = first.x + 8;
  const right = left + width;
  const line = points.filter(({ kept }) => kept);
  const marks = rest.map(({ x, y }) => ({ x, y, pad: 6 }));
  for (let x = left; x <= right; x += 4) {
    const end = line.findIndex((point) => point.x >= x);
    const from = line[end - 1];
    const to = line[end];
    if (from === undefined || to === undefined) continue;
    marks.push({ x, y: from.y + ((to.y - from.y) * (x - from.x)) / (to.x - from.x), pad: 1 });
  }
  const clear = (top: number, bottom: number) =>
    marks.every(
      ({ x, y, pad }) => x < left - pad || x > right + pad || y < top - pad || y > bottom + pad,
    );
  if (clear(first.y - 14, first.y - 3)) return "above";
  return clear(first.y + 7, first.y + 18) ? "below" : null;
};
