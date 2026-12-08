import { afterEach, describe, expect, type Mock, spyOn, test } from "bun:test";
import {
  markQuietEnd,
  QUIET_END,
  QUIET_SETTLE_MS,
} from "../../../src/components/thread/endRoom.ts";
import { installStickToBottomDom, openConversation } from "../../support/stickToBottomHarness.tsx";

installStickToBottomDom();

const CLEARED_LINES_PX = 62;
const NEW_TURN_PX = 300;
const FRAMES = 40;
const LATE_TURN_FRAMES = 6;
const QUIET_FRAMES = Math.ceil(QUIET_SETTLE_MS / 16) + 1;

type View = Awaited<ReturnType<typeof openConversation>>;

/** Plays frames and returns the offset after each one. */
const offsetsOver = async (view: View, frames: number) => {
  const offsets: Array<number> = [];
  for (let played = 0; played < frames; played += 1) {
    await view.frame();
    offsets.push(view.box.scrollTop);
  }

  return offsets;
};

/** The composer clears the lines it sent, which grows the view, and the send asks for the end. */
const sendFromTallComposer = async (view: View) => {
  view.box.viewport += CLEARED_LINES_PX;
  await view.clickScrollToEnd();
};

/** The live end has said nothing is live there for longer than it takes to count as settled. */
const settleQuietEnd = async (view: View) => {
  const marker = document.createElement("div");
  marker.setAttribute(QUIET_END, "");
  markQuietEnd(marker);
  view.box.content?.append(marker);
  await view.resize();
  await offsetsOver(view, QUIET_FRAMES);
};

/** Sends from a quiet end, and the new turn lands a few frames after the composer cleared. */
const sendWithLateTurn = async (view: View) => {
  await settleQuietEnd(view);
  const top = view.box.scrollTop;
  await sendFromTallComposer(view);
  const offsets = [view.box.scrollTop];
  await view.resize();
  offsets.push(...(await offsetsOver(view, LATE_TURN_FRAMES)));
  view.box.contentHeight += NEW_TURN_PX;
  await view.resize();
  offsets.push(...(await offsetsOver(view, FRAMES)));

  return { top, offsets };
};

const reducedMotion = (query: string) => ({
  matches: query === "(prefers-reduced-motion: reduce)",
  media: query,
  onchange: null,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
  dispatchEvent: () => false,
});

describe("useStickToBottom when a sent message clears a tall composer", () => {
  let mediaSpy: Mock<typeof window.matchMedia> | null = null;

  afterEach(() => {
    mediaSpy?.mockRestore();
    mediaSpy = null;
  });

  test("never lowers the offset before following the new turn down", async () => {
    const view = await openConversation(2_000);
    const top = view.box.scrollTop;

    await sendFromTallComposer(view);
    const afterSend = view.box.scrollTop;
    await view.resize();
    view.box.contentHeight += NEW_TURN_PX;
    await view.resize();
    const offsets = [afterSend, ...(await offsetsOver(view, FRAMES))];

    expect(Math.min(...offsets)).toBe(top);
    expect(view.box.gap).toBe(0);
  });

  test("never lowers the offset when the new turn lands in the same frame as the resize", async () => {
    const view = await openConversation(2_000);
    const top = view.box.scrollTop;

    await sendFromTallComposer(view);
    const afterSend = view.box.scrollTop;
    view.box.contentHeight += NEW_TURN_PX;
    await view.resize();
    const offsets = [afterSend, ...(await offsetsOver(view, FRAMES))];

    expect(Math.min(...offsets)).toBe(top);
    expect(view.box.gap).toBe(0);
  });

  test("keeps the room the send stands on while a quiet end waits for the new turn", async () => {
    const view = await openConversation(2_000);

    const { top, offsets } = await sendWithLateTurn(view);

    expect(Math.min(...offsets)).toBe(top);
    expect(view.box.gap).toBe(0);
  });

  test("keeps that room under reduced motion too", async () => {
    mediaSpy = spyOn(window, "matchMedia").mockImplementation(reducedMotion);
    const view = await openConversation(2_000);

    const { top, offsets } = await sendWithLateTurn(view);

    expect(Math.min(...offsets)).toBe(top);
    expect(view.box.gap).toBe(0);
  });
});
