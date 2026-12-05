import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { keepScroll } from "../../../../src/components/thread/crew/columnRewrap.ts";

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
