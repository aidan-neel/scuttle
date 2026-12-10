import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { rewrapAtOnce } from "../../../../src/components/thread/crew/columnRewrap.ts";
import { SETTLE_END } from "../../../../src/components/thread/crew/readerHold.ts";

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
  column.dataset.readingColumn = "";
  transcript.append(column);
  content.append(transcript);
  document.body.append(content);
  const state = { scrollTop, contentPx, writes: [] as Array<number> };
  Object.defineProperties(transcript, {
    clientHeight: { get: () => 600 },
    scrollHeight: { get: () => state.contentPx },
    scrollTop: {
      get: () => state.scrollTop,
      set: (value: number) => {
        state.scrollTop = Math.min(value, state.contentPx - 600);
        state.writes.push(state.scrollTop);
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
  prose.dataset.transcriptRow = "";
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

  test("lands a transcript at its end only after the view spends the end room the rewrap filled", () => {
    const { content, transcript, state } = scrolling(1400, 2000);
    transcript.addEventListener(SETTLE_END, () => {
      state.contentPx -= 120;
    });

    rewrapAtOnce(content, () => {
      state.contentPx = 2185;
    });

    expect(state.writes).toEqual([1465]);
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
