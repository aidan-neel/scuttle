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
import { type Frame, toFrames } from "./transitionFrames.ts";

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
  readonly faceDips: ReadonlyArray<string>;
  readonly seen: ReadonlyArray<string>;
}

const FACE_TRACKS = new Set(["Lead avatar", "inline avatar"]);
const REVEAL_TRACKS = [
  "Lead avatar",
  "inline avatar",
  "Lead row",
  "Lead permission card",
  "answer receipt",
  "checkpoint pill",
  "turn error",
  "handoff roster row",
];

/** Lead faces and revealed rows that leave by being clipped away while still at full opacity. */
export const revealPopOuts = (pops: ReadonlyArray<string>) =>
  pops.filter((pop) => REVEAL_TRACKS.some((name) => pop.startsWith(`${name} popped out:`)));
const FACE_LIT = 0.5;

/**
 * Frames where the Lead's face, gutter or inline, dims below half and then comes back. A face
 * counts as lit at half opacity or more with at least half its box left by its own clips; the
 * transcript scrolling it away does not dim it.
 */
export const findFaceDips = (frames: ReadonlyArray<Frame>, names: ReadonlyArray<string>) => {
  const level = frames.map((frame) => {
    const faces = frame.els.filter(
      ({ track, s }) => FACE_TRACKS.has(names[track] ?? "") && s.w * s.h > 0,
    );
    const lit = faces.map(({ s }) => (s.unscrolled >= (s.w * s.h) / 2 ? s.opacity : 0));
    return { t: frame.t, value: Math.max(0, ...lit) };
  });
  const dips: Array<string> = [];
  let wasLit = false;
  let dipFrom = Number.NaN;
  let dipLow = 1;
  for (const { t, value } of level) {
    if (value >= FACE_LIT) {
      if (!Number.isNaN(dipFrom)) {
        dips.push(
          `Lead face dims to ${dipLow.toFixed(2)} for ${Math.round(t - dipFrom)}ms before it shows again`,
        );
      }
      wasLit = true;
      dipFrom = Number.NaN;
      dipLow = 1;
    } else if (wasLit) {
      if (Number.isNaN(dipFrom)) dipFrom = t;
      dipLow = Math.min(dipLow, value);
    }
  }

  return dips;
};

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
    faceDips: findFaceDips(frames, names),
    seen: [...new Set(runs.map((run) => names[run.track] ?? "?"))],
  };
};

/**
 * A per-frame look at one detail the box probe can't see. `source` is a function expression
 * that returns `{ seen, problem }`: `seen` marks a frame caught mid-change, so a watch that never
 * saw one fails instead of passing on nothing, and `problem` names what is wrong in that frame.
 */
export interface FrameWatch {
  readonly label: string;
  readonly source: string;
  /** Reduced motion lands this change in one frame, so there is no mid-way frame to hold. */
  readonly motionOnly: boolean;
}

export interface FrameWatchReport {
  readonly seen: number;
  readonly problems: ReadonlyArray<string>;
}

export const startFrameWatch = (page: Page, watch: FrameWatch) =>
  page.eval(`(() => {
    const look = ${watch.source};
    const state = { seen: 0, problems: [], live: true };
    const tick = () => {
      if (!state.live) return;
      const { seen, problem } = look();
      if (seen) state.seen += 1;
      if (problem && state.problems.length < 6) state.problems.push(problem);
      requestAnimationFrame(tick);
    };
    window.__frameWatch = state;
    requestAnimationFrame(tick);
  })()`);

export const stopFrameWatch = async (page: Page): Promise<FrameWatchReport> => {
  const raw = await page.eval(`(() => {
    const state = window.__frameWatch;
    state.live = false;
    return JSON.stringify({ seen: state.seen, problems: state.problems });
  })()`);
  const parsed: unknown = JSON.parse(String(raw));
  const record = typeof parsed === "object" && parsed !== null ? parsed : {};
  const seen = "seen" in record && typeof record.seen === "number" ? record.seen : 0;
  const problems =
    "problems" in record && Array.isArray(record.problems) ? record.problems.map(String) : [];

  return { seen, problems };
};

const OPACITY_CHAIN = `(el) => {
  let value = 1;
  for (let node = el; node; node = node.parentElement) value *= Number(getComputedStyle(node).opacity);
  return value;
}`;

/**
 * The question wizard's leaving step has faded under 10% before the next one passes 10%, so no
 * frame shows two questions' words together. The blink check holds the other side: the place
 * never goes fully dark between them.
 */
export const QUESTION_STEP_OVERLAP: FrameWatch = {
  label: "the old question fades out before the new one fades in",
  motionOnly: false,
  source: `() => {
    const opacityOf = ${OPACITY_CHAIN};
    const layers = [...document.querySelectorAll("[data-question-step]")];
    const lit = layers.map(opacityOf).filter((value) => value >= 0.1);
    return {
      seen: layers.length > 1,
      problem: lit.length > 1 ? "two question steps show at once at opacity " + lit.map((v) => v.toFixed(2)).join(" and ") : null,
    };
  }`,
};

/**
 * The reply line the reader is on, the lowest one fully in view when the change starts, keeps its
 * place on screen within 2px through the change.
 */
export const READER_LINE_STILL: FrameWatch = {
  label: "the reply line the reader is on holds still",
  motionOnly: false,
  source: `(() => {
    let line = null;
    let base = 0;
    let reported = 0;
    return () => {
      const scroller = document.querySelector(${JSON.stringify(TRANSCRIPT_SCROLLER)});
      if (scroller === null) return { seen: false, problem: null };
      if (line === null) {
        const view = scroller.getBoundingClientRect();
        const lines = [...scroller.querySelectorAll("article[data-turn-id] .response-prose > *")];
        line = lines.findLast((el) => {
          const r = el.getBoundingClientRect();
          return r.height > 0 && r.top >= view.top && r.bottom <= view.bottom;
        }) ?? null;
        if (line === null) return { seen: false, problem: null };
        base = line.getBoundingClientRect().top;
      }
      if (!line.isConnected) return { seen: false, problem: "the reply line left the page" };
      const moved = line.getBoundingClientRect().top - base;
      if (Math.abs(moved) <= 2 || Math.abs(moved) < reported + 10) return { seen: true, problem: null };
      reported = Math.abs(moved);
      return { seen: true, problem: "the reply line moved " + moved.toFixed(1) + "px" };
    };
  })()`,
};

/**
 * A roster status's verb never shows without its separator: while "Canceled · " opens beside
 * the clock, any letter that shows comes with the whole "·", so it never reads "Canc26s".
 */
export const ROSTER_VERB_GAP: FrameWatch = {
  label: "the settled verb never shows flush against the clock",
  motionOnly: true,
  source: `() => {
    let seen = false;
    let problem = null;
    for (const status of document.querySelectorAll("[data-crew-handoff] li > span:last-child")) {
      const reveal = [...status.children].find((el) => getComputedStyle(el).overflowX === "clip");
      if (!reveal) continue;
      const box = reveal.getBoundingClientRect();
      const all = document.createRange();
      all.selectNodeContents(reveal);
      if (box.width < 0.5 || all.getBoundingClientRect().width <= box.width + 0.5) continue;
      seen = true;
      const margin = Number.parseFloat(getComputedStyle(reveal).overflowClipMargin) || 0;
      const [left, right] = [box.left - margin, box.right + margin];
      const walker = document.createTreeWalker(reveal, NodeFilter.SHOW_TEXT);
      const glyphs = [];
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        for (let i = 0; i < node.length; i += 1) {
          const range = document.createRange();
          range.setStart(node, i);
          range.setEnd(node, i + 1);
          const r = range.getBoundingClientRect();
          glyphs.push({ char: node.data[i], l: r.left, r: r.right });
        }
      }
      const dot = glyphs.find((g) => g.char === "·");
      if (!dot) continue;
      const shows = (g) => Math.min(g.r, right) - Math.max(g.l, left) > 0.5;
      const letters = glyphs.filter((g) => /\\p{L}/u.test(g.char) && shows(g));
      const whole = dot.l >= left - 0.5 && dot.r <= right + 0.5;
      if (letters.length > 0 && !whole) {
        problem = "the status reads \\"" + letters.map((g) => g.char).join("") + status.textContent.replace(reveal.textContent, "") + "\\" with its separator clipped";
      }
    }
    return { seen, problem };
  }`,
};

const SHOWN_SHARE = `(el, stop) => {
  const r = el.getBoundingClientRect();
  let [l, t, rr, b] = [r.left, r.top, r.right, r.bottom];
  for (let node = el.parentElement; node && node !== stop; node = node.parentElement) {
    const style = getComputedStyle(node);
    const c = node.getBoundingClientRect();
    if (style.overflowX !== "visible") [l, rr] = [Math.max(l, c.left), Math.min(rr, c.right)];
    if (style.overflowY !== "visible") [t, b] = [Math.max(t, c.top), Math.min(b, c.bottom)];
  }
  const whole = r.width * r.height;
  return whole > 0 ? (Math.max(0, rr - l) * Math.max(0, b - t)) / whole : 0;
}`;

/**
 * The handoff roster closing never leaves a blank gap where its rows were (the box still holds
 * most of its height while every row has faded out), and never clips its rows away while they
 * still show.
 */
export const ROSTER_CLOSES_IN_PLACE: FrameWatch = {
  label: "the roster's rows fade where they sit, with no blank gap and no clip at full opacity",
  motionOnly: false,
  source: `() => {
    const opacityOf = ${OPACITY_CHAIN};
    const shownShare = ${SHOWN_SHARE};
    const list = document.querySelector('[data-crew-handoff] ul[aria-label="Workers"]');
    if (!list || !list.parentElement) return { seen: false, problem: null };
    const box = list.parentElement;
    const stop = box.closest(${JSON.stringify(TRANSCRIPT_SCROLLER)});
    const boxH = box.getBoundingClientRect().height;
    const listH = list.getBoundingClientRect().height;
    const rows = [...list.querySelectorAll("li")];
    const seen = opacityOf(box) < 0.99 || Math.abs(boxH - listH) > 0.5;
    if (!seen || rows.length === 0) return { seen, problem: null };
    const lit = Math.max(...rows.map((row) => opacityOf(row) * shownShare(row, stop)));
    const opacity = Math.max(...rows.map(opacityOf));
    const share = Math.max(...rows.map((row) => shownShare(row, stop)));
    if (boxH >= 8 && boxH >= listH / 2 && lit < 0.05) {
      return { seen, problem: "the roster leaves a blank " + boxH.toFixed(0) + "px gap" };
    }
    if (opacity >= 0.5 && share < 0.05) {
      return { seen, problem: "the roster's rows are clipped away at opacity " + opacity.toFixed(2) };
    }
    return { seen, problem: null };
  }`,
};
