import type { Page } from "./cdpDriver.ts";
import { getNumber, records } from "./json.ts";
import { js, type ScenarioContext } from "./scenarioKit.ts";

const COLUMN = "[data-transcript-scroller] [data-reading-column]";
/** A turn's work row and a session's divider hold their place before and after they show. */
const PLACED = "[data-work-row], [data-context-tail]";
const CONTENT = `${COLUMN} :is(p, li, pre, [data-user-bubble], [data-typing-bubble], ${PLACED}, :not(:has(*)))`;

/** The scroller's bottom padding, the only blank space below the last thing in a transcript. */
const END_PADDING_PX = 32;
/** Rounding, and a line box that reaches a few pixels past the text it holds. */
const SLACK_PX = 10;
const FRAME_MS = 1000 / 60;
const MAX_STEP_PX = 80;
const SETTLED_PX = 1;

/**
 * Reads the transcript as every frame paints it: its offset, its scroll height, and how much empty
 * space the view shows between the last thing in it and its own bottom edge, which counts only once
 * there is something to scroll. A resize observer made
 * inside the frame reports last, after the page's own observers and right before the paint.
 */
const START = `(() => {
  const frames = [];
  let running = true;
  const read = () => {
    const box = document.querySelector("[data-transcript-scroller]");
    if (!box) return;
    let end = -Infinity;
    for (const el of document.querySelectorAll(${js(CONTENT)})) {
      if (!el.matches(${js(PLACED)}) && !el.checkVisibility({ visibilityProperty: true })) continue;
      const rect = el.getBoundingClientRect();
      if (rect.height > 1) end = Math.max(end, rect.bottom);
    }
    if (end === -Infinity) return;
    frames.push({
      t: performance.now(),
      top: box.scrollTop,
      height: box.scrollHeight,
      view: box.clientHeight,
      blank: box.scrollHeight > box.clientHeight ? box.getBoundingClientRect().bottom - end : 0,
    });
  };
  const tick = () => {
    if (!running) return;
    const beforePaint = new ResizeObserver(() => {
      beforePaint.disconnect();
      read();
    });
    beforePaint.observe(document.documentElement);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  window.__chatEnd = { stop: () => { running = false; return frames; } };
})()`;

export interface EndFrame {
  readonly t: number;
  readonly top: number;
  readonly height: number;
  readonly view: number;
  readonly blank: number;
}

/** What the reader saw while `act` ran and for `settleMs` after it. */
export const recordEnd = async (
  page: Page,
  act: () => Promise<unknown>,
  settleMs: number,
): Promise<ReadonlyArray<EndFrame>> => {
  await page.eval(START);
  await act();
  await Bun.sleep(settleMs);

  return records(await page.eval("window.__chatEnd.stop()"), "chat end frames").map((frame) => ({
    t: getNumber(frame, "t", "frame"),
    top: getNumber(frame, "top", "frame"),
    height: getNumber(frame, "height", "frame"),
    view: getNumber(frame, "view", "frame"),
    blank: getNumber(frame, "blank", "frame"),
  }));
};

interface Step {
  readonly px: number;
  /** The step at 60Hz, so a frame a loaded machine drew late doesn't read as a jump. */
  readonly pacedPx: number;
}

const stepsOf = (frames: ReadonlyArray<EndFrame>): ReadonlyArray<Step> =>
  frames.slice(1).map((frame, index) => {
    const previous = frames[index] ?? frame;
    const px = frame.top - previous.top;
    return { px, pacedPx: (px * FRAME_MS) / Math.max(FRAME_MS, frame.t - previous.t) };
  });

export const summarizeEnd = (frames: ReadonlyArray<EndFrame>) => {
  const steps = stepsOf(frames);
  const last = frames.at(-1);

  return {
    frames: frames.length,
    travelPx: Math.round((last?.top ?? 0) - (frames[0]?.top ?? 0)),
    maxBlankPx: Math.round(Math.max(...frames.map((frame) => frame.blank))),
    restBlankPx: Math.round(last?.blank ?? Number.NaN),
    biggestStepPx: Math.round(Math.max(0, ...steps.map((step) => Math.abs(step.pacedPx)))),
    biggestUpPx: Math.round(Math.max(0, ...steps.map((step) => -step.px))),
    restGapPx: last === undefined ? Number.NaN : Math.round(last.height - last.view - last.top),
  };
};

/** The view stayed on its content and came to rest at the end. */
export const checkRestsAtEnd = (
  ctx: ScenarioContext,
  label: string,
  frames: ReadonlyArray<EndFrame>,
  heldRoomPx = 0,
) => {
  const seen = summarizeEnd(frames);
  ctx.note(`${label}: ${JSON.stringify(seen)}`);
  ctx.check(
    `${label}: no frame shows blank space past the end of the content`,
    seen.maxBlankPx <= END_PADDING_PX + SLACK_PX + heldRoomPx,
    seen,
  );
  ctx.check(
    `${label}: no blank space is left once the view rests`,
    seen.restBlankPx <= END_PADDING_PX + SLACK_PX,
    seen,
  );
  ctx.check(
    `${label}: the view rests at the end`,
    seen.frames > 0 && seen.restGapPx <= SETTLED_PX,
    seen,
  );
  return seen;
};

/** The view rests at the end and only ever moved toward it. */
export const checkEnd = (
  ctx: ScenarioContext,
  label: string,
  frames: ReadonlyArray<EndFrame>,
  heldRoomPx = 0,
) => {
  const seen = checkRestsAtEnd(ctx, label, frames, heldRoomPx);
  ctx.check(`${label}: the view never jumps back`, seen.biggestUpPx <= SETTLED_PX, seen);
};

/** What the reader looks at stays where it is in every frame. */
export const checkHolds = (
  ctx: ScenarioContext,
  label: string,
  frames: ReadonlyArray<EndFrame>,
) => {
  const tops = frames.map((frame) => frame.top);
  const movedPx = Math.max(...tops) - Math.min(...tops);
  ctx.check(`${label}: the view holds still`, tops.length > 0 && movedPx <= SETTLED_PX, {
    movedPx,
  });
};

/** Without reduced motion, which lands each step at once, no frame carries the view far. */
export const checkEased = (
  ctx: ScenarioContext,
  label: string,
  frames: ReadonlyArray<EndFrame>,
) => {
  const { biggestStepPx } = summarizeEnd(frames);
  ctx.check(`${label}: the view eases instead of jumping`, biggestStepPx <= MAX_STEP_PX, {
    biggestStepPx,
  });
};
