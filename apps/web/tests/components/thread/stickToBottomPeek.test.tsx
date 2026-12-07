import { describe, expect, test } from "bun:test";
import { installStickToBottomDom, openConversation } from "../../support/stickToBottomHarness.tsx";

installStickToBottomDom();

const PEEK_PX = 118;

type View = Awaited<ReturnType<typeof openConversation>>;

/** Peek grows the dock, and the anchored turn's minimum height follows the smaller view. */
const openPeek = async (view: View) => {
  view.box.viewport -= PEEK_PX;
  view.box.contentHeight -= PEEK_PX;
  view.box.layout();
  await view.resize();
  await view.frame();
  await view.frame();
};

const closePeek = async (view: View) => {
  view.box.viewport += PEEK_PX;
  view.box.layout();
  await view.resize();
  await view.frame();
  view.box.contentHeight += PEEK_PX;
  await view.resize();
  await view.frame();
};

describe("useStickToBottom when Peek opens in the Crew Dock", () => {
  test("stays at the end without the pill when the view and the anchored turn shrink together", async () => {
    const view = await openConversation(2_000);

    await openPeek(view);

    await view.settle();
    expect(view.box.gap).toBe(0);
    expect(view.showsAtBottom()).toBe(true);
  });

  test("follows the new end when the dock collapses after Peek", async () => {
    const view = await openConversation(2_000);
    await openPeek(view);

    await closePeek(view);

    await view.settle();
    expect(view.box.gap).toBe(0);
    expect(view.showsAtBottom()).toBe(true);
  });

  test("keeps a reader 400 px up in place while Peek opens and closes", async () => {
    const view = await openConversation(2_000);
    const readingTop = view.box.scrollTop - 400;
    view.wheelTo(readingTop);
    await view.frame();

    await openPeek(view);
    expect(view.box.scrollTop).toBe(readingTop);
    expect(view.showsAtBottom()).toBe(false);

    await closePeek(view);
    expect(view.box.scrollTop).toBe(readingTop);
    expect(view.showsAtBottom()).toBe(false);
  });
});

describe("useStickToBottom when the reader clicks Scroll to end", () => {
  test("clears the pill and follows again at once when the view already sits at the end", async () => {
    const view = await openConversation(2_000);
    view.wheelTo(view.box.scrollTop - 200);
    await view.frame();
    expect(view.showsAtBottom()).toBe(false);
    view.box.contentHeight -= 200;
    view.box.layout();
    view.box.scrollPending = false;

    await view.clickScrollToEnd();

    await view.settle();
    expect(view.box.gap).toBe(0);
    expect(view.showsAtBottom()).toBe(true);

    view.box.contentHeight += 300;
    await view.resize();
    await view.frame();

    await view.settle();
    expect(view.box.gap).toBe(0);
  });
});

describe("useStickToBottom when the reader clicks Scroll to end right after opening", () => {
  test("eases the trip down instead of landing in one frame", async () => {
    const view = await openConversation(2_000, { fresh: true });
    view.wheelTo(view.box.scrollTop - 1_000);
    await view.frame();

    await view.clickScrollToEnd();

    expect(view.box.gap).toBeGreaterThan(0);
    await view.settle();
    expect(view.box.gap).toBe(0);
  });
});

describe("useStickToBottom while the composer morphs under a pinned view", () => {
  const COMPOSER_STEP_PX = 80;

  test("keeps the end in place in the frame the composer grows, before any animation frame", async () => {
    const view = await openConversation(2_000);

    view.box.viewport -= COMPOSER_STEP_PX;
    view.box.layout();
    await view.resize();

    expect(view.box.gap).toBe(0);
  });

  test("lands exactly on the end in the frame the composer shrinks, after layout clamped the offset", async () => {
    const view = await openConversation(2_000);

    view.box.viewport += COMPOSER_STEP_PX;
    view.box.layout();
    await view.resize();

    expect(view.box.gap).toBe(0);
    expect(view.box.scrollTop).toBe(view.box.contentHeight - view.box.viewport);
  });
});

describe("useStickToBottom while content animates its own growth", () => {
  test("carries a few pixels of growth a frame at once instead of trailing them", async () => {
    const view = await openConversation(2_000);

    for (let frame = 0; frame < 5; frame += 1) {
      view.box.contentHeight += 12;
      await view.resize();
      expect(view.box.gap).toBe(0);
      await view.frame();
    }
  });

  test("still eases a jump bigger than a frame's step", async () => {
    const view = await openConversation(2_000);

    view.box.contentHeight += 300;
    await view.resize();
    expect(view.box.gap).toBeGreaterThan(0);

    await view.settle();
    expect(view.box.gap).toBe(0);
  });
});
