import { describe, expect, test } from "bun:test";
import { installStickToBottomDom, openConversation } from "../../support/stickToBottomHarness.tsx";

installStickToBottomDom();

const CLEARED_LINES_PX = 62;
const NEW_TURN_PX = 300;
const FRAMES = 40;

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

describe("useStickToBottom when a sent message clears a tall composer", () => {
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
});
