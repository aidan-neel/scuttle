import type { Page } from "./cdpDriver.ts";
import { asRecord } from "./json.ts";

export const PERMISSION_CARD = "[data-permission-card]";

export interface ApprovalFrame {
  readonly t: number;
  readonly present: boolean;
  readonly leaving: boolean;
  /** The reveal box that clips the card, and the card's surface inside it. */
  readonly frameTop: number;
  readonly frameHeight: number;
  readonly surfaceTop: number;
  readonly surfaceBottom: number;
  /** The surface's opacity, multiplied up through the reveal box. */
  readonly opacity: number;
  /** Where the last turn's prompt bubble sits: content above the card. */
  readonly above: number;
  /** Where the last turn's box ends, margins that collapse out of it excluded. */
  readonly turnBottom: number;
  /** Where the transcript's list ends: everything after the card rides on it. */
  readonly listBottom: number;
  readonly composerTop: number;
}

export interface LayoutShift {
  readonly t: number;
  readonly value: number;
  readonly sources: ReadonlyArray<string>;
}

/**
 * Samples each painted frame of a permission card and its surroundings, and records every
 * layout-shift entry, including those right after a click that the page-wide score leaves out.
 */
const START = `(() => {
  const frames = [];
  const shifts = [];
  let running = true;
  const describe = (node) => {
    if (!(node instanceof Element)) return String(node?.nodeName ?? "?");
    const classes = String(node.className ?? "").split(" ");
    const cls = classes.slice(0, 3).join(".");
    return node.tagName.toLowerCase() + (cls ? "." + cls : "");
  };
  const observer = new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) {
      shifts.push({
        t: entry.startTime,
        value: entry.value,
        sources: (entry.sources ?? []).map((source) => {
          const from = Math.round(source.previousRect.y);
          const to = Math.round(source.currentRect.y);
          return describe(source.node) + " " + from + "->" + to;
        }),
      });
    }
  });
  observer.observe({ type: "layout-shift" });
  const opacityBetween = (from, to) => {
    let value = 1;
    for (let el = from; el; el = el.parentElement) {
      value *= Number(getComputedStyle(el).opacity);
      if (el === to) break;
    }
    return value;
  };
  const sample = () => {
    const turns = document.querySelectorAll("article[data-turn-id]");
    const last = turns[turns.length - 1];
    const bubbles = document.querySelectorAll("[data-user-bubble]");
    const card = document.querySelector(${JSON.stringify(PERMISSION_CARD)});
    const surface = card?.closest("[data-card-surface]") ?? null;
    const frame = surface?.parentElement ?? null;
    const composer = document.querySelector("form:has([data-composer-input])");
    const frameRect = frame?.getBoundingClientRect();
    const surfaceRect = surface?.getBoundingClientRect();
    frames.push({
      t: performance.now(),
      present: card !== null,
      leaving: card ? card.closest("[data-leaving]") !== null : false,
      frameTop: frameRect?.top ?? 0,
      frameHeight: frameRect?.height ?? 0,
      surfaceTop: surfaceRect?.top ?? 0,
      surfaceBottom: surfaceRect?.bottom ?? 0,
      opacity: surface && frame ? opacityBetween(surface, frame) : 0,
      above: bubbles[bubbles.length - 1]?.getBoundingClientRect().top ?? 0,
      turnBottom: last?.getBoundingClientRect().bottom ?? 0,
      listBottom: document.querySelector("[data-approval-scope]")?.getBoundingClientRect().bottom ?? 0,
      composerTop: composer?.getBoundingClientRect().top ?? 0,
    });
  };
  const tick = () => {
    if (!running) return;
    setTimeout(sample, 0);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  window.__approvalFrames = () => {
    running = false;
    observer.disconnect();
    return { frames, shifts };
  };
})()`;

export const startApprovalFrames = (page: Page) => page.eval(START);

const num = (value: unknown) => Number(value);

export const stopApprovalFrames = async (
  page: Page,
): Promise<{ frames: ReadonlyArray<ApprovalFrame>; shifts: ReadonlyArray<LayoutShift> }> => {
  const raw = asRecord(await page.eval("window.__approvalFrames()"), "approval frames");
  const frames = (Array.isArray(raw.frames) ? raw.frames : []).map((value) => {
    const frame = asRecord(value, "approval frame");
    return {
      t: num(frame.t),
      present: frame.present === true,
      leaving: frame.leaving === true,
      frameTop: num(frame.frameTop),
      frameHeight: num(frame.frameHeight),
      surfaceTop: num(frame.surfaceTop),
      surfaceBottom: num(frame.surfaceBottom),
      opacity: num(frame.opacity),
      above: num(frame.above),
      turnBottom: num(frame.turnBottom),
      listBottom: num(frame.listBottom),
      composerTop: num(frame.composerTop),
    };
  });
  const shifts = (Array.isArray(raw.shifts) ? raw.shifts : []).map((value) => {
    const shift = asRecord(value, "layout shift");
    return {
      t: num(shift.t),
      value: num(shift.value),
      sources: Array.isArray(shift.sources) ? shift.sources.map(String) : [],
    };
  });

  return { frames, shifts };
};

const round = (value: number) => Math.round(value * 10) / 10;

const FRAME_MS = 1000 / 60;

/** The biggest move between samples, scaled to one 16.7ms frame so a dropped frame isn't a snap. */
const largestStep = (frames: ReadonlyArray<ApprovalFrame>, read: (f: ApprovalFrame) => number) =>
  round(
    frames.slice(1).reduce((max, frame, index) => {
      const before = frames[index];
      if (before === undefined) return max;
      const step = Math.abs(read(frame) - read(before));
      return Math.max(max, (step * FRAME_MS) / Math.max(frame.t - before.t, FRAME_MS));
    }, 0),
  );

/** A frame where some of the card still shows while its clip cuts it off. */
const clipsVisibly = (frame: ApprovalFrame) =>
  frame.present &&
  frame.opacity > 0.05 &&
  (frame.surfaceBottom > frame.frameTop + frame.frameHeight + 0.5 ||
    frame.surfaceTop < frame.frameTop - 0.5);

/** How one card moved: its frames, whether it ever clipped while visible, and what it moved. */
export const cardMotion = (
  frames: ReadonlyArray<ApprovalFrame>,
  shifts: ReadonlyArray<LayoutShift>,
  phase: "arrive" | "leave",
) => {
  const moving = frames.filter((frame) => frame.present && frame.leaving === (phase === "leave"));
  const heights = moving.map((frame) => round(frame.frameHeight));
  const wrongWay = heights
    .slice(1)
    .filter((h, index) =>
      phase === "leave" ? h > (heights[index] ?? h) + 0.5 : h < (heights[index] ?? h) - 0.5,
    ).length;
  const gone = frames.findIndex((frame, index) => index > 0 && !frame.present);
  const lastShown = frames[gone - 1];
  const firstGone = frames[gone];
  const removal = (read: (f: ApprovalFrame) => number) =>
    lastShown === undefined || firstGone === undefined
      ? 0
      : round(Math.abs(read(firstGone) - read(lastShown)));

  return {
    frames: moving.length,
    ms: Math.round((moving.at(-1)?.t ?? 0) - (moving[0]?.t ?? 0)),
    heights: heights.join(","),
    wrongWay,
    lastHeight: round(lastShown?.frameHeight ?? 0),
    clippedVisible: frames.filter(clipsVisibly).length,
    aboveStep: largestStep(frames, (f) => f.above),
    aboveUp: round(
      Math.max(
        0,
        ...frames.slice(1).map((frame, index) => (frames[index]?.above ?? 0) - frame.above),
      ),
    ),
    followStep: largestStep(frames, (f) => f.listBottom),
    composerStep: largestStep(frames, (f) => f.composerTop),
    removalJump: removal((f) => f.listBottom),
    turnBoxRemoval: removal((f) => f.turnBottom),
    shift: Math.round(shifts.reduce((sum, s) => sum + s.value, 0) * 10_000) / 10_000,
    shiftSources: shifts
      .flatMap((s) => s.sources)
      .slice(0, 4)
      .join(" | "),
  };
};

export type CardMotion = ReturnType<typeof cardMotion>;
