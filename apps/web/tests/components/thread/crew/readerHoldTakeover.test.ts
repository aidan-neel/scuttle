import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test";
import { holdReader, readerScrolled } from "../../../../src/components/thread/crew/readerHold.ts";

const frames: Array<FrameRequestCallback> = [];

const runFrame = () => {
  for (const callback of frames.splice(0)) callback(performance.now());
};

class StillObserver {
  observe() {}
  unobserve() {}
  disconnect() {}
}

beforeAll(() => {
  GlobalRegistrator.register();
  Reflect.set(globalThis, "requestAnimationFrame", (callback: FrameRequestCallback) =>
    frames.push(callback),
  );
  Reflect.set(globalThis, "cancelAnimationFrame", () => {});
  Reflect.set(globalThis, "ResizeObserver", StillObserver);
  Object.defineProperty(HTMLElement.prototype, "animate", {
    configurable: true,
    value: () => ({ pause() {}, cancel() {}, currentTime: 0 }),
  });
});

afterEach(() => {
  frames.length = 0;
  document.body.innerHTML = "";
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
});

/** A transcript scrolled partway up a reply whose paragraph sits `above.px` down the content. */
const partwayUp = () => {
  const content = document.createElement("section");
  const transcript = document.createElement("div");
  const column = document.createElement("div");
  const prose = document.createElement("div");
  const line = document.createElement("p");
  column.dataset.readingColumn = "";
  prose.dataset.transcriptRow = "";
  prose.append(line);
  column.append(prose);
  transcript.append(column);
  content.append(transcript);
  document.body.append(content);
  const state = { scrollTop: 300, contentPx: 2000 };
  const above = { px: 700 };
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
  transcript.getBoundingClientRect = () => DOMRect.fromRect({ y: 0, width: 600, height: 600 });
  line.getBoundingClientRect = () =>
    DOMRect.fromRect({ y: above.px - state.scrollTop, width: 600, height: 48 });

  return { content, transcript, state, above };
};

/** Lands a rewrap that pushes the reader's paragraph from 700px to 862px down the content. */
const rewrapped = () => {
  const transcript = partwayUp();
  const hold = holdReader(transcript.content);
  transcript.state.contentPx = 2185;
  transcript.above.px = 862;
  hold.ease(1);
  hold.start();

  return { ...transcript, hold };
};

describe("holdReader partway up a reply", () => {
  test("keeps the reader's paragraph in place while the rows above it keep growing", () => {
    const { state, above, hold } = rewrapped();
    expect(state.scrollTop).toBe(462);

    above.px = 900;
    runFrame();

    expect(state.scrollTop).toBe(500);
    hold.stop();
  });

  test("lets go once the reader scrolls by keyboard or scrollbar, which sends no wheel event", () => {
    const { transcript, state, above, hold } = rewrapped();

    state.scrollTop = 100;
    transcript.dispatchEvent(new Event("scroll"));
    above.px = 900;
    runFrame();

    expect(state.scrollTop).toBe(100);
    hold.stop();
  });

  test("lets go when the reader scrolls between frames, before the scroll event arrives", () => {
    const { state, above, hold } = rewrapped();

    state.scrollTop = 640;
    above.px = 900;
    runFrame();

    expect(state.scrollTop).toBe(640);
    hold.stop();
  });
});

describe("readerScrolled", () => {
  test("ignores the offset the hold itself wrote", () => {
    expect(readerScrolled({ written: 462, top: 462, max: 1585 })).toBe(false);
  });

  test("counts any other offset as the reader taking over", () => {
    expect(readerScrolled({ written: 462, top: 100, max: 1585 })).toBe(true);
    expect(readerScrolled({ written: 462, top: 1585, max: 1585 })).toBe(true);
  });

  test("does not count the browser clamping the offset to a shorter end", () => {
    expect(readerScrolled({ written: 462, top: 400, max: 400 })).toBe(false);
  });
});
