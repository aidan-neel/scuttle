import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
  COLUMN_REWRAPPED,
  rewrapAtOnce,
} from "../../../../src/components/thread/crew/columnRewrap.ts";

beforeAll(() => {
  GlobalRegistrator.register();
});

afterAll(async () => {
  await GlobalRegistrator.unregister();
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

  return { content, column, transcript, state };
};

/** A reply paragraph laid out `above` px down the content, which a rewrap can push further. */
const paragraph = (
  column: HTMLElement,
  transcript: HTMLElement,
  state: { scrollTop: number },
  above: { px: number },
) => {
  const prose = document.createElement("div");
  prose.className = "response-prose";
  const line = document.createElement("p");
  prose.append(line);
  column.append(prose);
  transcript.getBoundingClientRect = () => DOMRect.fromRect({ y: 0, width: 600, height: 600 });
  line.getBoundingClientRect = () =>
    DOMRect.fromRect({ y: above.px - state.scrollTop, width: 600, height: 48 });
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

  test("keeps the paragraph the reader is on in place when the rewrap grows the rows above it", () => {
    const { content, column, transcript, state } = scrolling(300, 2000);
    const above = { px: 700 };
    paragraph(column, transcript, state, above);

    rewrapAtOnce(content, () => {
      state.contentPx = 2185;
      above.px = 862;
    });

    expect(state.scrollTop).toBe(462);
  });

  test("leaves a transcript the reader scrolled up where it is", () => {
    const { content, state } = scrolling(300, 2000);

    rewrapAtOnce(content, () => {
      state.contentPx = 2185;
    });

    expect(state.scrollTop).toBe(300);
  });
});
