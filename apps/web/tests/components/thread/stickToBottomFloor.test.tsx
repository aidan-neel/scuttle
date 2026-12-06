import { describe, expect, test } from "bun:test";
import { installStickToBottomDom, openConversation } from "../../support/stickToBottomHarness.tsx";

installStickToBottomDom();

const CARD_PX = 331;

type View = Awaited<ReturnType<typeof openConversation>>;

/** Layout gives the card's height back and clamps the offset it stood on. */
const shrink = async (view: View, px: number) => {
  view.box.contentHeight -= px;
  view.box.layout();
  await view.resize();
  await view.frame();
};

/** A tall card at the end of the transcript says it leaves, closes, and is gone. */
const closeCard = async (view: View) => {
  const release = await view.holdEnd();
  await shrink(view, CARD_PX);
  release();
  await view.frame();
};

const roomOf = (view: View) => view.box.content?.style.paddingBottom ?? "";

describe("useStickToBottom when content at the end leaves while the view follows it", () => {
  test("keeps the text in view where it was and leaves the room as blank space", async () => {
    const view = await openConversation(2_000);
    const top = view.box.scrollTop;

    await closeCard(view);

    await view.settle();
    expect(view.box.scrollTop).toBe(top);
    expect(roomOf(view)).toBe(`${CARD_PX}px`);
    expect(view.box.gap).toBe(0);
    expect(view.showsAtBottom()).toBe(true);
  });

  test("lets content that grows afterwards fill the room without moving the view", async () => {
    const view = await openConversation(2_000);
    const top = view.box.scrollTop;
    await closeCard(view);

    view.box.contentHeight += 20;
    await view.resize();
    await view.settle();

    expect(view.box.scrollTop).toBe(top);
    expect(roomOf(view)).toBe(`${CARD_PX - 20}px`);
    expect(view.box.gap).toBe(0);
  });

  test("follows growth past the room once the room is used up", async () => {
    const view = await openConversation(2_000);
    const top = view.box.scrollTop;
    await closeCard(view);

    view.box.contentHeight += CARD_PX + 20;
    await view.resize();
    await view.settle();

    expect(roomOf(view)).toBe("");
    expect(view.box.scrollTop).toBe(top + 20);
    expect(view.box.gap).toBe(0);
  });

  test("never piles up room when cards come and go one after another", async () => {
    const view = await openConversation(2_000);
    await closeCard(view);

    for (const _ of [1, 2, 3]) {
      view.box.contentHeight += CARD_PX;
      await view.resize();
      await view.settle();
      await closeCard(view);
    }

    expect(roomOf(view)).toBe(`${CARD_PX}px`);
    expect(view.showsAtBottom()).toBe(true);
  });

  test("gives the room back as the reader scrolls up, never moving what they read", async () => {
    const view = await openConversation(2_000);
    await closeCard(view);

    const readingTop = view.box.scrollTop - 200;
    view.wheelTo(readingTop);
    await view.frame();
    expect(view.box.scrollTop).toBe(readingTop);
    expect(roomOf(view)).toBe(`${CARD_PX - 200}px`);
    expect(view.box.gap).toBe(0);

    view.wheelTo(readingTop - 400);
    await view.frame();
    expect(view.box.scrollTop).toBe(readingTop - 400);
    expect(roomOf(view)).toBe("");
  });

  test("keeps the text still in the frame the dock shrinks over the room, growing the room instead", async () => {
    const view = await openConversation(2_000);
    await closeCard(view);
    const top = view.box.scrollTop;

    view.box.viewport += 60;
    view.box.layout();
    await view.resize();

    expect(view.box.scrollTop).toBe(top);
    await view.settle();
    expect(view.box.scrollTop).toBe(top);
    expect(roomOf(view)).toBe(`${CARD_PX + 60}px`);
    expect(view.box.gap).toBe(0);
  });

  test("lets content shrink as before once nothing at the end is leaving", async () => {
    const view = await openConversation(2_000);
    const top = view.box.scrollTop;

    await shrink(view, 100);

    expect(roomOf(view)).toBe("");
    expect(view.box.scrollTop).toBe(top - 100);
  });

  test("does not hold a view the reader scrolled away from", async () => {
    const view = await openConversation(2_000);
    view.wheelTo(view.box.scrollTop - 100);
    await view.frame();

    await closeCard(view);

    expect(roomOf(view)).toBe("");
  });
});
