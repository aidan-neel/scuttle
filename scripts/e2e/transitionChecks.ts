import type { Frame, Sample, Words } from "./transitionFrames.ts";

const FRAME_MS = 16.7;
const MAX_STEP_PX = 40;
const SHOWN_OPACITY = 0.95;
const GONE_OPACITY = 0.05;
const CROSSFADE_OPACITY = 0.8;
const BLINK_MS = 600;
const SETTLE_MS = 400;
const SETTLE_PX = 8;

const enough = (area: number, s: Sample) => area >= Math.min(200, (s.w * s.h) / 2) && area > 0;
const shown = (s: Sample) =>
  enough(s.area, s) && s.clippedH >= Math.min(8, s.h / 2) && s.opacity >= GONE_OPACITY;
const round = (value: number) => Math.round(value * 10) / 10;
const sameBox = (a: Sample, b: Sample) =>
  Math.abs(a.x - b.x) <= 2 &&
  Math.abs(a.y - b.y) <= 2 &&
  Math.abs(a.h - b.h) <= 2 &&
  a.area >= b.area * 0.9;

const CLOCK = /\b(?:\d+h \d{2}m|\d+m \d{2}s|\d+s)\b/g;

/** Words with every live clock and number blanked, so "59s" -> "1m 00s" reads as one tick. */
export const tickless = (text: string | null) =>
  (text ?? "").replace(CLOCK, "⏱").replace(/\d+/g, "#");

const scrolledAway = (s: Sample) =>
  s.opacity >= GONE_OPACITY && enough(s.unscrolled, s) && !shown(s);
const stateOf = (s: Sample | null) =>
  s === null ? "not in the page" : `op ${round(s.opacity)}, ${Math.round(s.area)}px² showing`;

export interface Run {
  readonly track: number;
  readonly id: number;
  readonly samples: ReadonlyArray<Sample>;
  readonly before: Sample | null;
  readonly after: Sample | null;
  readonly fromStart: boolean;
  readonly toEnd: boolean;
}

/** Splits each element's history into stretches where it showed on screen. */
export const visibleRuns = (frames: ReadonlyArray<Frame>): ReadonlyArray<Run> => {
  const byElement = new Map<number, { track: number; at: Array<[number, Sample]> }>();
  frames.forEach((frame, index) => {
    for (const { track, id, s } of frame.els) {
      const entry = byElement.get(id) ?? { track, at: [] };
      entry.at.push([index, s]);
      byElement.set(id, entry);
    }
  });

  const runs: Array<Run> = [];
  for (const [id, { track, at }] of byElement) {
    let current: Array<Sample> = [];
    let startIndex = -1;
    let lastIndex = -1;
    const near = (index: number) => at.find(([i]) => i === index)?.[1] ?? null;
    const close = () => {
      if (current.length > 0) {
        runs.push({
          track,
          id,
          samples: current,
          before: near(startIndex - 1),
          after: near(lastIndex + 1),
          fromStart: startIndex === 0,
          toEnd: lastIndex === frames.length - 1,
        });
      }
      current = [];
    };

    for (const [index, s] of at) {
      if (!shown(s) || (current.length > 0 && index !== lastIndex + 1)) close();
      if (!shown(s)) continue;
      if (current.length === 0) startIndex = index;
      current.push(s);
      lastIndex = index;
    }
    close();
  }

  return runs;
};

const settledFrom = (samples: ReadonlyArray<Sample>, from: Sample, direction: 1 | -1) => {
  const target = from.t + direction * SETTLE_MS;
  const ordered = direction === 1 ? samples : samples.toReversed();

  return ordered.find((s) => direction * (s.t - target) >= 0) ?? ordered.at(-1) ?? from;
};

const describeSample = (s: Sample) =>
  `op ${round(s.opacity)} box ${round(s.x)},${round(s.y)} ${round(s.w)}x${round(s.h)}${s.text === null ? "" : ` "${s.text.slice(0, 40)}"`}`;

export const findPops = (runs: ReadonlyArray<Run>, names: ReadonlyArray<string>) => {
  const ins = runs.flatMap((run) => {
    const first = run.samples[0];
    if (run.fromStart || first === undefined || first.opacity < SHOWN_OPACITY) return [];
    if (run.before !== null && scrolledAway(run.before)) return [];
    return sameBox(first, settledFrom(run.samples, first, 1)) ? [{ run, at: first }] : [];
  });
  const outs = runs.flatMap((run) => {
    const last = run.samples.at(-1);
    if (run.toEnd || last === undefined || last.opacity < SHOWN_OPACITY) return [];
    if (run.after !== null && scrolledAway(run.after)) return [];
    return sameBox(last, settledFrom(run.samples, last, -1)) ? [{ run, at: last }] : [];
  });
  const handover = (a: (typeof ins)[number], b: (typeof ins)[number]) =>
    a.run.track === b.run.track &&
    a.run.id !== b.run.id &&
    Math.abs(a.at.t - b.at.t) <= FRAME_MS * 2.5 &&
    Math.abs(a.at.x - b.at.x) <= 2 &&
    Math.abs(a.at.y - b.at.y) <= 2;

  const pops: Array<string> = [];
  const swaps: Array<string> = [];
  for (const pop of ins) {
    const left = outs.find((out) => handover(out, pop));
    const name = names[pop.run.track] ?? "?";
    if (left === undefined) {
      pops.push(`${name} popped in: ${describeSample(pop.at)}; was ${stateOf(pop.run.before)}`);
    } else if (tickless(left.at.text) !== tickless(pop.at.text)) {
      swaps.push(`${name} swapped "${left.at.text}" -> "${pop.at.text}" in one frame`);
    }
  }
  for (const pop of outs) {
    if (ins.some((other) => handover(pop, other))) continue;
    const name = names[pop.run.track] ?? "?";
    pops.push(`${name} popped out: ${describeSample(pop.at)}; then ${stateOf(pop.run.after)}`);
  }

  return { pops, swaps };
};

/**
 * Words that change at full opacity between two frames: a text node rewritten in place, or one
 * dropped while another arrives. A crossfade's words arrive and leave at low opacity instead.
 */
const swappedWords = (before: Sample, after: Sample) => {
  const solid = (words: ReadonlyArray<Words>) =>
    new Map(words.filter((w) => w[2] >= SHOWN_OPACITY).map((w) => [w[0], w[1]]));
  const [was, now] = [solid(before.words), solid(after.words)];
  const present = (words: ReadonlyArray<Words>) => new Set(words.map((w) => w[0]));
  const [wasPresent, nowPresent] = [present(before.words), present(after.words)];
  const rewritten = [...was].filter(
    ([id, value]) => now.has(id) && tickless(now.get(id) ?? "") !== tickless(value),
  );
  const dropped = [...was].filter(([id]) => !nowPresent.has(id)).map(([, value]) => value);
  const arrived = [...now].filter(([id]) => !wasPresent.has(id)).map(([, value]) => value);
  const replaced =
    dropped.length > 0 &&
    arrived.length > 0 &&
    tickless(dropped.join(" ")) !== tickless(arrived.join(" "));

  return rewritten.length > 0 || replaced;
};

export const findTextSwaps = (runs: ReadonlyArray<Run>, names: ReadonlyArray<string>) =>
  runs.flatMap((run) =>
    run.samples.slice(1).flatMap((s, i) => {
      const before = run.samples[i];
      if (before === undefined || s.text === null || before.text === null) return [];
      if (!swappedWords(before, s)) return [];
      return [`${names[run.track] ?? "?"} text "${before.text}" -> "${s.text}" in one frame`];
    }),
  );

interface Move {
  readonly label: string;
  readonly rate: number;
  readonly detail: string;
}

/** A value per frame, or null where it cannot be seen; `masked` marks a step a crossfade hides. */
type Point = readonly [t: number, value: number | null, masked: boolean];

const stepAt = (series: ReadonlyArray<Point>, i: number) => {
  const before = series[i - 1]?.[1] ?? null;
  const after = series[i]?.[1] ?? null;
  return before === null || after === null ? null : after - before;
};

const still = (delta: number | null) => delta === null || Math.abs(delta) <= 0.5;

const smoothScrollFrames = (frames: ReadonlyArray<Frame>): ReadonlySet<number> => {
  const deltas = frames.map((frame, i) => {
    const prev = frames[i - 1]?.scroll?.[0];
    const curr = frame.scroll?.[0];
    return prev === undefined || curr === undefined ? null : curr - prev;
  });
  const smooth = new Set<number>();
  for (let i = 1; i < frames.length; i += 1) {
    const delta = deltas[i] ?? null;
    if (still(delta) || delta === null) continue;
    const prev = deltas[i - 1] ?? null;
    const next = deltas[i + 1] ?? null;
    const continues =
      (prev !== null && Math.sign(prev) === Math.sign(delta) && !still(prev)) ||
      (next !== null && Math.sign(next) === Math.sign(delta) && !still(next));
    if (continues) smooth.add(frames[i]!.t);
  }
  return smooth;
};

/**
 * The fastest step in a series, in px per 16.7ms. A step between still frames is one jump
 * however long its frame took, so a long frame never excuses it; a step inside running motion
 * is scaled by its frame's length. During a smooth multi-frame scroll, vertical edges are judged
 * in transcript content coordinates so fast smooth scrolling isn't mistaken for a layout jump,
 * while isolated single-frame scroll snaps are still caught on screen coordinates.
 */
const fastest = (
  label: string,
  series: ReadonlyArray<Point>,
  layoutSeries?: ReadonlyArray<Point>,
  smoothScroll?: ReadonlySet<number>,
): Move | null => {
  let worst: Move | null = null;
  let travel = 0;
  let moving = 0;
  for (let i = 1; i < series.length; i += 1) {
    const [t0] = series[i - 1] ?? [0];
    const [t1, , masked] = series[i] ?? [0, null, false];
    const screenDelta = stepAt(series, i);
    const delta =
      layoutSeries !== undefined && smoothScroll?.has(t1) ? stepAt(layoutSeries, i) : screenDelta;
    if (delta === null) continue;

    travel += Math.abs(delta);
    if (Math.abs(delta) > 0.5) moving += 1;
    if (masked) continue;

    const prevDelta =
      layoutSeries !== undefined && smoothScroll?.has(t0)
        ? stepAt(layoutSeries, i - 1)
        : stepAt(series, i - 1);
    const [t2] = series[i + 1] ?? [0];
    const nextDelta =
      layoutSeries !== undefined && smoothScroll?.has(t2)
        ? stepAt(layoutSeries, i + 1)
        : stepAt(series, i + 1);
    const isolated = still(prevDelta) && still(nextDelta);
    const rate = isolated
      ? Math.abs(delta)
      : (Math.abs(delta) * FRAME_MS) / Math.max(t1 - t0, FRAME_MS);
    if (rate > MAX_STEP_PX && (worst === null || rate > worst.rate)) {
      worst = { label, rate, detail: `${round(delta)}px in ${round(t1 - t0)}ms` };
    }
  }
  if (worst === null) return null;

  return {
    ...worst,
    detail: `${worst.detail} (${round(worst.rate)}px/16.7ms; travel ${round(travel)}px over ${moving} frames)`,
  };
};

const onScreen = (s: Sample, edge: number) => (edge >= s.ct - 1 && edge <= s.cb + 1 ? edge : null);

type Dimension = readonly [
  name: string,
  pick: (s: Sample) => number | null,
  pickLayout: ((s: Sample) => number | null) | undefined,
  masked: (s: Sample) => boolean,
];

const DIMENSIONS: ReadonlyArray<Dimension> = [
  ["x", (s: Sample) => s.x, undefined, () => false],
  [
    "y",
    (s: Sample) => onScreen(s, s.vy),
    (s: Sample) => (onScreen(s, s.vy) === null ? null : s.y),
    () => false,
  ],
  [
    "bottom",
    (s: Sample) => onScreen(s, s.vy + s.h),
    (s: Sample) => (onScreen(s, s.vy + s.h) === null ? null : s.y + s.h),
    () => false,
  ],
  ["width", (s: Sample) => s.w, undefined, (s: Sample) => s.opacity < CROSSFADE_OPACITY],
];

/**
 * Any edge that moves faster than 40px per 16.7ms on screen (excluding continuous multi-frame
 * scrolling, which is checked in content coordinates so layout jumps still fail). A scroll
 * correction that holds a row in place is not a move; an isolated scroll snap that shoves rows
 * is. A top or bottom edge counts only while it is inside the area the element can show in, so a
 * container's off-screen edge never does. A width step is masked only on a frame where the
 * element shows at under 80% opacity, the way a crossfaded rewrap does.
 */
export const findFast = (
  runs: ReadonlyArray<Run>,
  frames: ReadonlyArray<Frame>,
  names: ReadonlyArray<string>,
) => {
  const smoothScroll = smoothScrollFrames(frames);
  const moves: Array<Move> = [];
  for (const run of runs) {
    const name = names[run.track] ?? "?";
    for (const [dim, pick, pickLayout, masked] of DIMENSIONS) {
      const series = run.samples.map((s) => [s.t, pick(s), masked(s)] as const);
      const layoutSeries =
        pickLayout === undefined
          ? undefined
          : run.samples.map((s) => [s.t, pickLayout(s), masked(s)] as const);
      const move = fastest(`${name} ${dim}`, series, layoutSeries, smoothScroll);
      if (move !== null) moves.push(move);
    }
  }

  const gaps = frames.flatMap((f) =>
    f.scroll === null ? [] : [[f.t, f.scroll[1], false] as const],
  );
  const gapContent = frames.flatMap((f) => {
    if (f.scroll === null) return [];
    const [top, gap] = f.scroll;
    return [[f.t, gap > 0 ? gap - top : null, false] as const];
  });
  const endGap = fastest("transcript bottom gap", gaps, gapContent, smoothScroll);
  if (endGap !== null) moves.push(endGap);

  const worstPerLabel = new Map<string, Move>();
  for (const move of moves) {
    const known = worstPerLabel.get(move.label);
    if (known === undefined || move.rate > known.rate) worstPerLabel.set(move.label, move);
  }

  return [...worstPerLabel.values()]
    .toSorted((a, b) => b.rate - a.rate)
    .map((move) => `${move.label}: ${move.detail}`);
};

/** A slot whose strongest visible element fades below 5% and comes back within 600ms. */
export const findBlinks = (frames: ReadonlyArray<Frame>, names: ReadonlyArray<string>) =>
  names.flatMap((name, track) => {
    const level = frames.map((frame) => {
      const values = frame.els
        .filter((el) => el.track === track && (shown(el.s) || scrolledAway(el.s)))
        .map((el) => el.s.opacity);
      return [frame.t, Math.max(0, ...values)] as const;
    });

    const blinks: Array<string> = [];
    let lit = false;
    let darkAt: number | null = null;
    for (const [t, value] of level) {
      if (value >= 0.5) {
        if (darkAt !== null && t - darkAt <= BLINK_MS) {
          blinks.push(`${name} dark for ${round(t - darkAt)}ms`);
        }
        lit = true;
        darkAt = null;
      } else if (value < GONE_OPACITY && lit && darkAt === null) {
        darkAt = t;
      }
    }

    return blinks;
  });

/** The first leg of 8px or more that a later leg of 8px or more takes back the other way. */
const thereAndBack = (values: ReadonlyArray<number>) => {
  const start = values[0];
  if (start === undefined) return null;

  let direction = 0;
  let extreme = start;
  for (const value of values) {
    if (direction === 0) {
      if (Math.abs(value - start) >= SETTLE_PX)
        [direction, extreme] = [Math.sign(value - start), value];
      continue;
    }
    if (direction * (value - extreme) > 0) {
      extreme = value;
      continue;
    }
    if (direction * (extreme - value) >= SETTLE_PX) {
      return { out: extreme - start, back: value - extreme };
    }
  }

  return null;
};

/** Rows that move or resize one way and then back, instead of settling once. */
export const findReversals = (runs: ReadonlyArray<Run>, names: ReadonlyArray<string>) => {
  const found = new Map<string, string>();
  for (const run of runs) {
    const name = names[run.track] ?? "?";
    for (const [dim, pick] of DIMENSIONS) {
      const label = `${name} ${dim}`;
      if (found.has(label)) continue;

      const pair = thereAndBack(run.samples.map(pick).filter((value) => value !== null));
      if (pair !== null) {
        found.set(label, `${label}: ${round(pair.out)}px then ${round(pair.back)}px back`);
      }
    }
  }

  return [...found.values()];
};
