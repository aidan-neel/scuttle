import type { Page } from "./cdpDriver.ts";
import { asRecord } from "./json.ts";

export interface QuestionFrame {
  readonly t: number;
  readonly form: number;
  readonly gap: number;
  readonly turnBottom: number;
  readonly layers: ReadonlyArray<{ readonly opacity: number; readonly inert: boolean }>;
  readonly receipt: number;
  readonly scroll: { readonly top: number; readonly height: number; readonly client: number };
}

/**
 * Samples each painted frame of a question flow: the composer's height, how far the transcript
 * sits from its end, where the last turn ends on screen, the question's step layers, and the
 * answer receipt's height. It reads after paint, so it sees what the reader saw.
 */
const START = `(() => {
  const frames = [];
  let running = true;
  const scrollerOf = (node) => {
    for (let el = node?.parentElement; el; el = el.parentElement) {
      if (/(auto|scroll)/.test(getComputedStyle(el).overflowY) && el.scrollHeight > el.clientHeight) return el;
    }
    return null;
  };
  const sample = () => {
    const turns = document.querySelectorAll("article[data-turn-id]");
    const last = turns[turns.length - 1];
    const scroller = scrollerOf(last);
    const form = document.querySelector("form:has([data-composer-input])");
    const question = document.querySelector('[aria-label="Question from the agent"]');
    const receipt = document.querySelector("[data-question-receipt]")?.parentElement?.parentElement;
    frames.push({
      t: performance.now(),
      form: form?.getBoundingClientRect().height ?? 0,
      gap: scroller ? scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight : -1,
      turnBottom: last && scroller ? last.getBoundingClientRect().bottom - scroller.getBoundingClientRect().bottom : 0,
      layers: [...(question?.querySelectorAll("[data-question-step]") ?? [])].map((layer) => ({
        opacity: Number(getComputedStyle(layer).opacity),
        inert: layer.inert,
      })),
      receipt: receipt ? receipt.getBoundingClientRect().height : -1,
      scroll: { top: scroller?.scrollTop ?? 0, height: scroller?.scrollHeight ?? 0, client: scroller?.clientHeight ?? 0 },
    });
  };
  const tick = () => {
    if (!running) return;
    setTimeout(sample, 0);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  window.__questionFrames = () => {
    running = false;
    return frames;
  };
})()`;

export const startQuestionFrames = (page: Page) => page.eval(START);

export const stopQuestionFrames = async (page: Page): Promise<ReadonlyArray<QuestionFrame>> => {
  const raw = await page.eval("window.__questionFrames()");
  if (!Array.isArray(raw)) return [];
  return raw.map((value) => {
    const frame = asRecord(value, "question frame");
    const layers = Array.isArray(frame.layers) ? frame.layers : [];
    const scroll = asRecord(frame.scroll, "scroll");
    return {
      t: Number(frame.t),
      form: Number(frame.form),
      gap: Number(frame.gap),
      turnBottom: Number(frame.turnBottom),
      layers: layers.map((layer) => {
        const record = asRecord(layer, "step layer");
        return { opacity: Number(record.opacity), inert: record.inert === true };
      }),
      receipt: Number(frame.receipt),
      scroll: {
        top: Number(scroll.top),
        height: Number(scroll.height),
        client: Number(scroll.client),
      },
    };
  });
};

/** Frames where the composer changed height, with the transcript's distance from its end. */
export const morphFrames = (frames: ReadonlyArray<QuestionFrame>) =>
  frames.filter(
    (frame, index) => index > 0 && Math.abs(frame.form - (frames[index - 1]?.form ?? 0)) > 0.5,
  );

/** Frames where the step area shows no layer at even half strength. */
export const blankStepFrames = (frames: ReadonlyArray<QuestionFrame>) =>
  frames.filter(
    (frame) =>
      frame.layers.length > 0 && frame.layers.reduce((sum, layer) => sum + layer.opacity, 0) < 0.6,
  ).length;

/** Frames with two step layers where the fading one still takes input. */
export const liveLeavingFrames = (frames: ReadonlyArray<QuestionFrame>) =>
  frames.filter(
    (frame) => frame.layers.length > 1 && frame.layers.filter((l) => !l.inert).length > 1,
  ).length;

/**
 * The longest step a moving box may take per 16.7ms of elapsed time. A snappy spring over the
 * 110px receipt peaks near 50px; the same box appearing in one frame steps 110px.
 */
export const STEP_LIMIT_PX = 64;
/** The shortest time a box may take to open and still read as motion. */
export const MIN_TRAVEL_MS = 80;
const FRAME_MS = 1000 / 60;

/** Each step scaled to one 16.7ms frame, so a dropped frame under load doesn't read as a snap. */
export const stepsPerFrame = (
  samples: ReadonlyArray<{ readonly t: number; readonly value: number }>,
): ReadonlyArray<number> =>
  samples.slice(1).map((sample, index) => {
    const before = samples[index] ?? sample;
    const elapsed = Math.max(sample.t - before.t, FRAME_MS);
    return (Math.abs(sample.value - before.value) * FRAME_MS) / elapsed;
  });

/**
 * How the receipt grew from its first frame on screen: its settled height, how long it took, and
 * its biggest step per 16.7ms frame.
 */
export const receiptMotion = (frames: ReadonlyArray<QuestionFrame>) => {
  const shown = frames.filter((frame) => frame.receipt >= 0);
  const settled = shown.at(-1)?.receipt ?? 0;
  const growing = shown.filter((frame) => frame.receipt > 0.5 && frame.receipt < settled - 0.5);
  const steps = stepsPerFrame(shown.map((frame) => ({ t: frame.t, value: frame.receipt })));
  return {
    settled: Math.round(settled),
    growMs: Math.round((growing.at(-1)?.t ?? 0) - (growing[0]?.t ?? 0)),
    maxStep: Math.round(Math.max(0, ...steps)),
  };
};

/** Each frame as [ms, composer, gap, receipt, scrollTop, scrollHeight, clientHeight], to trace a gap. */
export const scrollFrames = (frames: ReadonlyArray<QuestionFrame>) =>
  frames.map((frame) =>
    [
      frame.t,
      frame.form,
      frame.gap,
      frame.receipt,
      frame.scroll.top,
      frame.scroll.height,
      frame.scroll.client,
    ].map(Math.round),
  );
