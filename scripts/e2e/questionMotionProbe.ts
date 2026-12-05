import type { Page } from "./cdpDriver.ts";
import { asRecord } from "./json.ts";

export interface QuestionFrame {
  readonly form: number;
  readonly gap: number;
  readonly turnBottom: number;
  readonly layers: ReadonlyArray<{ readonly opacity: number; readonly inert: boolean }>;
  readonly receipt: number;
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
      form: form?.getBoundingClientRect().height ?? 0,
      gap: scroller ? scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight : -1,
      turnBottom: last && scroller ? last.getBoundingClientRect().bottom - scroller.getBoundingClientRect().bottom : 0,
      layers: [...(question?.querySelectorAll("[data-question-step]") ?? [])].map((layer) => ({
        opacity: Number(getComputedStyle(layer).opacity),
        inert: layer.inert,
      })),
      receipt: receipt ? receipt.getBoundingClientRect().height : -1,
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
    return {
      form: Number(frame.form),
      gap: Number(frame.gap),
      turnBottom: Number(frame.turnBottom),
      layers: layers.map((layer) => {
        const record = asRecord(layer, "step layer");
        return { opacity: Number(record.opacity), inert: record.inert === true };
      }),
      receipt: Number(frame.receipt),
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

/** The receipt's heights from its first frame on screen, so a pop shows as one full-height frame. */
export const receiptHeights = (frames: ReadonlyArray<QuestionFrame>) =>
  frames.map((frame) => frame.receipt).filter((height) => height >= 0);
