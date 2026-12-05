import type { Page } from "./cdpDriver.ts";
import { asRecord } from "./json.ts";
import { TRANSCRIPT_SCROLLER } from "./motionProbe.ts";

/** A named group of elements the probe samples every frame; `text` also watches their words. */
interface Track {
  readonly name: string;
  readonly selector: string;
  readonly text?: boolean;
}

export const TRACKS: ReadonlyArray<Track> = [
  { name: "turn", selector: "article[data-turn-id]" },
  { name: "reply", selector: "article[data-turn-id] .response-prose" },
  { name: "prompt bubble", selector: "[data-user-bubble]" },
  { name: "Lead avatar", selector: "[data-bot-gutter], [data-bot-lead] > span:first-child > span" },
  { name: "Lead permission card", selector: "[data-permission-card]" },
  { name: "checkpoint pill", selector: 'article span[title^="Checkpoint #"]', text: true },
  { name: "answer receipt", selector: '[aria-label="Answered question"]' },
  { name: "handoff line", selector: "[data-crew-handoff]" },
  {
    name: "handoff label",
    selector: "[data-crew-handoff] > button > span:not([aria-hidden])",
    text: true,
  },
  { name: "handoff face", selector: "[data-crew-handoff] > button > span[aria-hidden] > span" },
  { name: "handoff roster row", selector: "[data-crew-handoff] li", text: true },
  { name: "Lead row", selector: "[data-bot-lead]", text: true },
  { name: "waiting worker", selector: "[data-waiting-worker]", text: true },
  { name: "workers line", selector: "[data-crew-workers]", text: true },
  { name: "tail face", selector: "[data-crew-workers] > span[aria-hidden] > span" },
  { name: "needs-you cue", selector: "[data-crew-workers] .text-warning", text: true },
  { name: "workers timer", selector: "[data-crew-workers] > span:last-child > :last-child" },
  { name: "worker ask card", selector: "[data-crew-ask]" },
  { name: "question", selector: '[aria-label="Question from the agent"]' },
  { name: "question step", selector: "[data-question-step]" },
  { name: "composer", selector: "form:has([data-composer-input])" },
  { name: "send slot", selector: "form [data-send-state]" },
  { name: "send glyph", selector: "form [data-send-state] > span" },
  { name: "stop hold", selector: "[data-stop-slot-hold]" },
  { name: "reading column", selector: `${TRANSCRIPT_SCROLLER} > .max-w-composer` },
  { name: "rail", selector: "[data-crew-rail-slot]" },
  { name: "rail row", selector: "[data-crew-rail] li" },
  { name: "rail summary", selector: "[data-crew-rail] h2 + span", text: true },
  { name: "calibration", selector: "[data-tx-calibrate]", text: true },
];

/**
 * Samples every frame: each tracked element's clipped box (in transcript content coordinates when
 * it scrolls with the transcript), the part left once the transcript's own scroll clip is ignored,
 * its opacity times its ancestors', and its words for text tracks, plus the transcript's scroll
 * offset and the blank space between the reading column's end and the transcript's bottom edge.
 */
const PROBE = `(() => {
  const SCROLLER = ${JSON.stringify(TRANSCRIPT_SCROLLER)};
  const TRACKS = ${JSON.stringify(TRACKS)};
  const ids = new WeakMap();
  let nextId = 1;
  let frames = [];
  let generation = 0;
  const idOf = (el) => {
    if (!ids.has(el)) ids.set(el, nextId++);
    return ids.get(el);
  };
  const bottomGap = (scroller) => {
    const column = scroller.querySelector(":scope > .max-w-composer");
    if (!column) return 0;
    return Math.max(0, scroller.getBoundingClientRect().bottom - column.getBoundingClientRect().bottom);
  };
  const tick = (mine, now) => {
    if (mine !== generation) return;
    const memo = new Map();
    const scroller = document.querySelector(SCROLLER);
    const top = scroller ? scroller.getBoundingClientRect().top : 0;
    const visibleArea = (r, c) =>
      Math.max(0, Math.min(r.right, c.r) - Math.max(r.left, c.l)) *
      Math.max(0, Math.min(r.bottom, c.b) - Math.max(r.top, c.t));
    const chain = (node) => {
      if (!node || node === document.documentElement) {
        const open = { l: -Infinity, t: -Infinity, r: Infinity, b: Infinity };
        return { opacity: 1, clip: { l: 0, t: 0, r: innerWidth, b: innerHeight }, inner: open };
      }
      const known = memo.get(node);
      if (known) return known;
      const up = chain(node.parentElement);
      const style = getComputedStyle(node);
      const value = { opacity: up.opacity * Number(style.opacity), clip: up.clip, inner: up.inner };
      if (style.visibility === "hidden" || style.display === "none") value.opacity = 0;
      if (style.overflowX !== "visible" || style.overflowY !== "visible") {
        const r = node.getBoundingClientRect();
        const cut = (c) => ({
          l: style.overflowX !== "visible" ? Math.max(c.l, r.left) : c.l,
          r: style.overflowX !== "visible" ? Math.min(c.r, r.right) : c.r,
          t: style.overflowY !== "visible" ? Math.max(c.t, r.top) : c.t,
          b: style.overflowY !== "visible" ? Math.min(c.b, r.bottom) : c.b,
        });
        value.clip = cut(up.clip);
        value.inner = cut(up.inner);
      }
      if (node === scroller) value.inner = { l: -Infinity, t: -Infinity, r: Infinity, b: Infinity };
      memo.set(node, value);
      return value;
    };
    const els = [];
    TRACKS.forEach((track, index) => {
      for (const el of document.querySelectorAll(track.selector)) {
        const r = el.getBoundingClientRect();
        const own = chain(el);
        const clip = own.clip;
        const h = Math.max(0, Math.min(r.bottom, clip.b) - Math.max(r.top, clip.t));
        const inside = scroller !== null && scroller.contains(el);
        const y = inside ? r.top - top + scroller.scrollTop : r.top;
        const words = [];
        if (track.text) {
          const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
          for (let node = walker.nextNode(); node; node = walker.nextNode()) {
            const value = node.nodeValue.replace(/\\s+/g, " ").trim();
            const opacity = chain(node.parentElement).opacity;
            if (value.length > 0 && opacity >= 0.05) words.push([idOf(node), value, opacity]);
          }
        }
        const text = track.text ? words : null;
        const area = visibleArea(r, clip);
        const unscrolled = visibleArea(r, own.inner);
        els.push([index, idOf(el), r.left, y, r.width, r.height, area, h, unscrolled, own.opacity, text]);
      }
    });
    frames.push({
      t: now,
      scroll: scroller ? [scroller.scrollTop, bottomGap(scroller)] : null,
      els,
    });
    requestAnimationFrame((now) => tick(mine, now));
  };
  window.__transitions = {
    begin: () => {
      frames = [];
      generation += 1;
      const mine = generation;
      requestAnimationFrame((now) => tick(mine, now));
    },
    end: () => {
      generation += 1;
      return frames;
    },
  };
})()`;

interface Sample {
  readonly t: number;
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
  readonly area: number;
  readonly clippedH: number;
  readonly unscrolled: number;
  readonly opacity: number;
  readonly text: string | null;
  readonly words: ReadonlyArray<Words>;
}

/** One text node: its id, its words, and its opacity times its ancestors'. */
type Words = readonly [number, string, number];

interface Frame {
  readonly t: number;
  readonly scroll: readonly [number, number] | null;
  readonly els: ReadonlyArray<{ readonly track: number; readonly id: number; readonly s: Sample }>;
}

export interface TransitionReport {
  readonly frames: number;
  readonly ms: number;
  readonly pops: ReadonlyArray<string>;
  readonly fast: ReadonlyArray<string>;
  readonly blinks: ReadonlyArray<string>;
  readonly swaps: ReadonlyArray<string>;
  readonly seen: ReadonlyArray<string>;
}

export const installTransitionProbe = (page: Page) => page.eval(PROBE);

export const beginTransition = async (page: Page) => {
  await page.eval("window.__transitions.begin()");
  await Bun.sleep(80);
};

const toWords = (raw: ReadonlyArray<unknown>): ReadonlyArray<Words> =>
  raw.map((entry) => {
    const [id, value, opacity] = Array.isArray(entry) ? entry : [];
    return [Number(id), String(value), Number(opacity)] as const;
  });

const toFrames = (raw: unknown): ReadonlyArray<Frame> =>
  (Array.isArray(raw) ? raw : []).map((value) => {
    const frame = asRecord(value, "transition frame");
    const t = Number(frame.t);
    const scroll = Array.isArray(frame.scroll)
      ? ([Number(frame.scroll[0]), Number(frame.scroll[1])] as const)
      : null;
    const els = (Array.isArray(frame.els) ? frame.els : []).map((entry) => {
      const row = Array.isArray(entry) ? entry : [];
      const [track, id, x, y, w, h, area, clippedH, unscrolled, opacity, text] = row;
      return {
        track: Number(track),
        id: Number(id),
        s: {
          t,
          x: Number(x),
          y: Number(y),
          w: Number(w),
          h: Number(h),
          area: Number(area),
          clippedH: Number(clippedH),
          unscrolled: Number(unscrolled),
          opacity: Number(opacity),
          text: Array.isArray(text)
            ? toWords(text)
                .map((w) => w[1])
                .join(" ")
            : null,
          words: Array.isArray(text) ? toWords(text) : [],
        },
      };
    });
    return { t, scroll, els };
  });

const FRAME_MS = 16.7;
const MAX_STEP_PX = 40;
const SHOWN_OPACITY = 0.95;
const GONE_OPACITY = 0.05;
const BLINK_MS = 600;
const SETTLE_MS = 400;

const enough = (area: number, s: Sample) => area >= Math.min(200, (s.w * s.h) / 2) && area > 0;
const shown = (s: Sample) =>
  enough(s.area, s) && s.clippedH >= Math.min(8, s.h / 2) && s.opacity >= GONE_OPACITY;
const round = (value: number) => Math.round(value * 10) / 10;
const sameBox = (a: Sample, b: Sample) =>
  Math.abs(a.x - b.x) <= 2 &&
  Math.abs(a.y - b.y) <= 2 &&
  Math.abs(a.h - b.h) <= 2 &&
  a.area >= b.area * 0.9;
const digitless = (text: string | null) => (text ?? "").replace(/\d+/g, "#");
const scrolledAway = (s: Sample) =>
  s.opacity >= GONE_OPACITY && enough(s.unscrolled, s) && !shown(s);
const stateOf = (s: Sample | null) =>
  s === null ? "not in the page" : `op ${round(s.opacity)}, ${Math.round(s.area)}px² showing`;

interface Run {
  readonly track: number;
  readonly id: number;
  readonly samples: ReadonlyArray<Sample>;
  readonly before: Sample | null;
  readonly after: Sample | null;
  readonly fromStart: boolean;
  readonly toEnd: boolean;
}

/** Splits each element's history into stretches where it showed on screen. */
const visibleRuns = (frames: ReadonlyArray<Frame>): ReadonlyArray<Run> => {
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

const findPops = (runs: ReadonlyArray<Run>, names: ReadonlyArray<string>) => {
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
    } else if (digitless(left.at.text) !== digitless(pop.at.text)) {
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
    ([id, value]) => now.has(id) && digitless(now.get(id) ?? "") !== digitless(value),
  );
  const dropped = [...was].filter(([id]) => !nowPresent.has(id)).map(([, value]) => value);
  const arrived = [...now].filter(([id]) => !wasPresent.has(id)).map(([, value]) => value);
  const replaced =
    dropped.length > 0 &&
    arrived.length > 0 &&
    digitless(dropped.join(" ")) !== digitless(arrived.join(" "));
  return rewritten.length > 0 || replaced;
};

const findTextSwaps = (runs: ReadonlyArray<Run>, names: ReadonlyArray<string>) =>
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

const fastest = (label: string, series: ReadonlyArray<readonly [number, number]>): Move | null => {
  let worst: Move | null = null;
  let travel = 0;
  let moving = 0;
  for (let i = 1; i < series.length; i += 1) {
    const [t0, v0] = series[i - 1] ?? [0, 0];
    const [t1, v1] = series[i] ?? [0, 0];
    const delta = v1 - v0;
    travel += Math.abs(delta);
    if (Math.abs(delta) > 0.5) moving += 1;
    const rate = (Math.abs(delta) * FRAME_MS) / Math.max(t1 - t0, FRAME_MS);
    if (rate > MAX_STEP_PX && (worst === null || rate > worst.rate)) {
      worst = { label, rate, detail: `${round(delta)}px in ${round(t1 - t0)}ms` };
    }
  }
  return worst === null
    ? null
    : {
        ...worst,
        detail: `${worst.detail} (${round(worst.rate)}px/16.7ms; travel ${round(travel)}px over ${moving} frames)`,
      };
};

const findFast = (
  runs: ReadonlyArray<Run>,
  frames: ReadonlyArray<Frame>,
  names: ReadonlyArray<string>,
) => {
  const moves: Array<Move> = [];
  for (const run of runs) {
    const name = names[run.track] ?? "?";
    const series = (pick: (s: Sample) => number) => run.samples.map((s) => [s.t, pick(s)] as const);
    for (const [dim, pick] of [
      ["x", (s: Sample) => s.x],
      ["y", (s: Sample) => s.y],
      ["width", (s: Sample) => s.w],
      ["height", (s: Sample) => s.h],
    ] as const) {
      const move = fastest(`${name} ${dim}`, series(pick));
      if (move !== null) moves.push(move);
    }
  }
  const scrolls = frames.flatMap((f) => (f.scroll === null ? [] : [[f.t, f.scroll] as const]));
  const scrollTop = fastest(
    "transcript scroll",
    scrolls.map(([t, s]) => [t, s[0]] as const),
  );
  const endGap = fastest(
    "transcript bottom gap",
    scrolls.map(([t, s]) => [t, s[1]] as const),
  );
  for (const move of [scrollTop, endGap]) if (move !== null) moves.push(move);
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
const findBlinks = (frames: ReadonlyArray<Frame>, names: ReadonlyArray<string>) =>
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

export const endTransition = async (page: Page): Promise<TransitionReport> => {
  const frames = toFrames(await page.eval("window.__transitions.end()"));
  const names = TRACKS.map((track) => track.name);
  const runs = visibleRuns(frames);
  const { pops, swaps } = findPops(runs, names);
  const seen = [...new Set(runs.map((run) => names[run.track] ?? "?"))];
  return {
    frames: frames.length,
    ms: Math.round((frames.at(-1)?.t ?? 0) - (frames[0]?.t ?? 0)),
    pops,
    fast: findFast(runs, frames, names),
    blinks: findBlinks(frames, names),
    swaps: [...swaps, ...findTextSwaps(runs, names)],
    seen,
  };
};
