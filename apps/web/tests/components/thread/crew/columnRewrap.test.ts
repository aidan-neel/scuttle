import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  COLUMN_REWRAPPED,
  keepScroll,
  rewrapAtOnce,
} from "../../../../src/components/thread/crew/columnRewrap.ts";

beforeAll(() => {
  GlobalRegistrator.register();
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

const box = (className: string, scrollTop: number, height: number) => {
  const element = document.createElement("div");
  element.className = className;
  Object.defineProperty(element, "scrollTop", { value: scrollTop });
  element.getBoundingClientRect = () => DOMRect.fromRect({ width: 600, height });
  return element;
};

const conversation = () => {
  const content = document.createElement("section");
  const transcript = box("overflow-y-auto", 120, 700);
  const column = box("max-w-composer", 0, 1800);
  const log = box("max-h-40 overflow-y-auto", 40, 160);
  const logLine = box("", 0, 18);
  log.append(logLine);
  column.append(log);
  transcript.append(column);
  content.append(transcript);
  document.body.append(content);

  return { content, column, logLine };
};

describe("keepScroll", () => {
  test("floors the scrolled transcript's reading column through the rewrap and frees it a frame later", () => {
    const { content, column } = conversation();
    const frames: Array<FrameRequestCallback> = [];
    const raf = globalThis.requestAnimationFrame;
    globalThis.requestAnimationFrame = (callback) => frames.push(callback);
    let during = "";

    keepScroll(content, () => {
      during = column.style.minHeight;
    });
    for (const frame of frames) frame(0);
    globalThis.requestAnimationFrame = raf;

    expect(during).toBe("1800px");
    expect(column.style.minHeight).toBe("");
  });

  test("leaves a scrolled box inside the transcript alone, since only the transcript can clamp the rows", () => {
    const { content, logLine } = conversation();
    let during = "";

    keepScroll(content, () => {
      during = logLine.style.minHeight;
    });

    expect(during).toBe("");
  });
});

/** A transcript whose content height the test sets, scrolled to `scrollTop`. */
const scrolling = (scrollTop: number, contentPx: number) => {
  const content = document.createElement("section");
  const transcript = document.createElement("div");
  const column = document.createElement("div");
  column.className = "max-w-composer";
  transcript.append(column);
  content.append(transcript);
  document.body.append(content);
  const state = { scrollTop, contentPx };
  Object.defineProperties(transcript, {
    clientHeight: { get: () => 600 },
    scrollHeight: { get: () => state.contentPx },
    scrollTop: {
      get: () => state.scrollTop,
      set: (value: number) => {
        state.scrollTop = Math.min(value, state.contentPx - 600);
      },
    },
  });

  return { content, column, state };
};

describe("rewrapAtOnce", () => {
  test("keeps a transcript resting at its end at its end when the rewrap grows it", () => {
    const { content, state } = scrolling(1400, 2000);

    rewrapAtOnce(content, () => {
      state.contentPx = 2185;
    });

    expect(state.scrollTop).toBe(1585);
  });

  test("lets the column's measured parts follow before it reads the new end", () => {
    const { content, column, state } = scrolling(1400, 2000);
    column.addEventListener(COLUMN_REWRAPPED, () => {
      state.contentPx = 1815;
    });

    rewrapAtOnce(content, () => {
      state.contentPx = 1890;
    });

    expect(state.scrollTop).toBe(1215);
  });

  test("leaves a transcript the reader scrolled up where it is", () => {
    const { content, state } = scrolling(300, 2000);

    rewrapAtOnce(content, () => {
      state.contentPx = 2185;
    });

    expect(state.scrollTop).toBe(300);
  });
});
