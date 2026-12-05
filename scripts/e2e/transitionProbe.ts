import type { Page } from "./cdpDriver.ts";
import { TRANSCRIPT_SCROLLER } from "./motionProbe.ts";
import {
  findBlinks,
  findFast,
  findPops,
  findReversals,
  findTextSwaps,
  visibleRuns,
} from "./transitionChecks.ts";
import { toFrames } from "./transitionFrames.ts";

/** A named group of elements the probe samples every frame; `text` also watches their words. */
interface Track {
  readonly name: string;
  readonly selector: string;
  readonly text?: boolean;
}

export const TRACK_SELECTOR = {
  introActions: "header.isolate > div.mt-2",
  turnError: 'article [class*="border-danger/25"]',
  scrollToEnd: ".pointer-events-auto.rounded-chip.bg-canvas",
} as const;

export const TRACKS: ReadonlyArray<Track> = [
  { name: "intro actions", selector: TRACK_SELECTOR.introActions, text: true },
  { name: "turn", selector: "article[data-turn-id]" },
  { name: "reply", selector: "article[data-turn-id] .response-prose" },
  { name: "reply line", selector: "article[data-turn-id] .response-prose > *" },
  { name: "prompt bubble", selector: "[data-user-bubble]" },
  { name: "Lead avatar", selector: "[data-bot-gutter], [data-bot-lead] > span:first-child > span" },
  { name: "Lead permission card", selector: "[data-permission-card]" },
  { name: "inline avatar", selector: '[class*="54.5rem]/transcript:block"]' },
  { name: "turn error", selector: TRACK_SELECTOR.turnError, text: true },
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
  { name: "workers timer", selector: "[data-crew-clock]" },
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
  { name: "scroll to end", selector: TRACK_SELECTOR.scrollToEnd, text: true },
  { name: "rail summary", selector: "[data-crew-rail] h2 + span", text: true },
  { name: "calibration", selector: "[data-tx-calibrate]", text: true },
];

/**
 * Samples every frame at performance.now: each tracked element's clipped box (in transcript
 * content coordinates when it scrolls with the transcript, and on screen), the part left once the
 * transcript's own scroll clip is ignored, its opacity times its ancestors', and its words for
 * text tracks, plus the transcript's scroll offset and the blank space between the reading
 * column's end and the transcript's bottom edge.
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
  const tick = (mine) => {
    if (mine !== generation) return;
    const now = performance.now();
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
        els.push([index, idOf(el), r.left, y, r.top, clip.t, clip.b, r.width, r.height, area, h, unscrolled, own.opacity, text]);
      }
    });
    frames.push({
      t: now,
      scroll: scroller ? [scroller.scrollTop, bottomGap(scroller)] : null,
      els,
    });
    requestAnimationFrame(() => tick(mine));
  };
  window.__transitions = {
    begin: () => {
      frames = [];
      generation += 1;
      const mine = generation;
      requestAnimationFrame(() => tick(mine));
    },
    end: () => {
      generation += 1;
      return frames;
    },
  };
})()`;

export interface TransitionReport {
  readonly frames: number;
  readonly ms: number;
  readonly pops: ReadonlyArray<string>;
  readonly fast: ReadonlyArray<string>;
  readonly blinks: ReadonlyArray<string>;
  readonly swaps: ReadonlyArray<string>;
  readonly reversals: ReadonlyArray<string>;
  readonly seen: ReadonlyArray<string>;
}

export const installTransitionProbe = (page: Page) => page.eval(PROBE);

export const beginTransition = async (page: Page) => {
  await page.eval("window.__transitions.begin()");
  await Bun.sleep(80);
};

export const endTransition = async (page: Page): Promise<TransitionReport> => {
  const frames = toFrames(await page.eval("window.__transitions.end()"));
  const names = TRACKS.map((track) => track.name);
  const runs = visibleRuns(frames);
  const { pops, swaps } = findPops(runs, names);

  return {
    frames: frames.length,
    ms: Math.round((frames.at(-1)?.t ?? 0) - (frames[0]?.t ?? 0)),
    pops,
    fast: findFast(runs, frames, names),
    blinks: findBlinks(frames, names),
    swaps: [...swaps, ...findTextSwaps(runs, names)],
    reversals: findReversals(runs, names),
    seen: [...new Set(runs.map((run) => names[run.track] ?? "?"))],
  };
};
