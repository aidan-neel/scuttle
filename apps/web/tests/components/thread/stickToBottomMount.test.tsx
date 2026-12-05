import { describe, expect, test } from "bun:test";
import { installStickToBottomDom, openConversation } from "../../support/stickToBottomHarness.tsx";

installStickToBottomDom();

describe("useStickToBottom after a conversation opens", () => {
  test("stays at the bottom when a second height change lands before the follow's scroll event", async () => {
    const view = await openConversation(2_000);
    expect(view.box.gap).toBe(0);

    view.box.contentHeight += 150;
    await view.resize();
    view.box.contentHeight += 400;
    await view.frame();
    await view.resize();
    await view.frame();

    expect(view.box.gap).toBe(0);
    expect(view.showsAtBottom()).toBe(true);
  });

  test("stays at the bottom when content grows right after the turn window mounts earlier turns", async () => {
    const view = await openConversation(2_000);

    await view.holdScroll(() => {
      view.box.contentHeight += 1_200;
    });
    view.box.contentHeight += 300;
    await view.frame();
    await view.resize();
    await view.frame();

    expect(view.box.gap).toBe(0);
    expect(view.showsAtBottom()).toBe(true);
  });

  test("lets a reader who scrolls up keep their place while content keeps growing", async () => {
    const view = await openConversation(2_000);
    const readingTop = view.box.scrollTop - 120;

    view.box.scrollTo(readingTop);
    await view.frame();
    view.box.contentHeight += 500;
    await view.resize();
    await view.frame();

    expect(view.box.scrollTop).toBe(readingTop);
    expect(view.box.gap).toBe(620);
    expect(view.showsAtBottom()).toBe(false);
  });

  test("lets a reader scroll up in the same frame that content grows", async () => {
    const view = await openConversation(2_000);
    const readingTop = view.box.scrollTop - 60;

    view.box.contentHeight += 400;
    view.box.scrollTo(readingTop);
    await view.frame();
    await view.resize();
    await view.frame();

    expect(view.box.scrollTop).toBe(readingTop);
    expect(view.showsAtBottom()).toBe(false);
  });
});

describe("useStickToBottom when the view itself resizes", () => {
  test("stays pinned and snaps to the new bottom when the dock grows under a pinned reader", async () => {
    const view = await openConversation(2_000);

    view.box.viewport -= 180;
    view.box.layout();
    await view.resize();
    await view.frame();
    await view.frame();

    expect(view.box.gap).toBe(0);
    expect(view.showsAtBottom()).toBe(true);

    view.box.contentHeight += 300;
    await view.resize();
    await view.frame();

    expect(view.box.gap).toBe(0);
    expect(view.showsAtBottom()).toBe(true);
  });

  test("follows again when the dock grows under a reader that collapsing content left at the end", async () => {
    const view = await openConversation(2_000);
    view.box.scrollTo(view.box.scrollTop - 100);
    await view.frame();
    view.box.contentHeight -= 100;
    view.box.layout();
    await view.frame();
    await view.resize();
    expect(view.box.gap).toBe(0);

    view.box.viewport -= 180;
    view.box.layout();
    await view.resize();
    await view.frame();
    view.box.contentHeight += 300;
    await view.resize();
    await view.frame();

    expect(view.box.gap).toBe(0);
    expect(view.showsAtBottom()).toBe(true);
  });

  test("keeps a reader who scrolled up in place when the dock grows", async () => {
    const view = await openConversation(2_000);
    const readingTop = view.box.scrollTop - 400;
    view.box.scrollTo(readingTop);
    await view.frame();

    view.box.viewport -= 180;
    view.box.layout();
    await view.resize();
    await view.frame();
    view.box.contentHeight += 300;
    await view.resize();
    await view.frame();

    expect(view.box.scrollTop).toBe(readingTop);
    expect(view.showsAtBottom()).toBe(false);
  });

  test("clears the scroll-to-end state when the content shrinks to fit the view", async () => {
    const view = await openConversation(2_000);
    view.box.scrollTo(0);
    await view.frame();
    expect(view.showsAtBottom()).toBe(false);

    view.box.contentHeight = 400;
    view.box.layout();
    await view.resize();
    await view.frame();

    expect(view.showsAtBottom()).toBe(true);

    view.box.contentHeight = 1_400;
    await view.resize();
    await view.frame();

    expect(view.box.gap).toBe(0);
  });
});
