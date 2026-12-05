import { describe, expect, test } from "bun:test";
import { installStickToBottomDom, openConversation } from "../../support/stickToBottomHarness.tsx";

installStickToBottomDom();

describe("useStickToBottom when layout moves a pinned view", () => {
  test("keeps following when content shrinks and regrows during the ease to the end", async () => {
    const view = await openConversation(2_000);

    view.box.contentHeight -= 3;
    view.box.layout();
    view.box.contentHeight += 3;
    await view.resize();
    await view.frame();
    view.box.contentHeight += 200;
    await view.resize();

    await view.settle();
    expect(view.box.gap).toBe(0);
    expect(view.showsAtBottom()).toBe(true);
  });

  test("returns to the end when layout moves the offset up without a resize", async () => {
    const view = await openConversation(2_000);

    view.box.scrollTo(view.box.scrollTop - 40);
    await view.frame();

    await view.settle();
    expect(view.box.gap).toBe(0);
    expect(view.showsAtBottom()).toBe(true);
  });

  test("follows to the new end after content above the reader shrinks", async () => {
    const view = await openConversation(2_000);

    view.box.contentHeight -= 300;
    view.box.layout();
    await view.frame();
    view.box.contentHeight += 120;
    await view.resize();

    await view.settle();
    expect(view.box.gap).toBe(0);
    expect(view.showsAtBottom()).toBe(true);
  });
});

describe("useStickToBottom when the reader scrolls away", () => {
  test("lets go when the reader drags the scrollbar up", async () => {
    const view = await openConversation(2_000);
    const readingTop = view.box.scrollTop - 200;

    view.dragScrollbarTo(readingTop);
    await view.frame();
    view.releasePointer();
    view.box.contentHeight += 300;
    await view.resize();
    await view.settle();

    expect(view.box.scrollTop).toBe(readingTop);
    expect(view.showsAtBottom()).toBe(false);
  });

  test("lets go when the reader presses Page Up", async () => {
    const view = await openConversation(2_000);
    const readingTop = view.box.scrollTop - 500;

    document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "PageUp", bubbles: true }));
    view.box.scrollTo(readingTop);
    await view.frame();
    view.box.contentHeight += 300;
    await view.resize();
    await view.settle();

    expect(view.box.scrollTop).toBe(readingTop);
    expect(view.showsAtBottom()).toBe(false);
  });

  test("keeps following when an arrow key moves the caret in a text field", async () => {
    const view = await openConversation(2_000);
    const field = document.createElement("textarea");
    document.body.append(field);

    field.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    view.box.scrollTo(view.box.scrollTop - 60);
    await view.frame();

    await view.settle();
    expect(view.box.gap).toBe(0);
  });

  test("keeps following when Space presses a button whose card then collapses", async () => {
    const view = await openConversation(2_000);
    const allow = document.createElement("button");
    document.body.append(allow);

    allow.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true }));
    view.box.scrollTo(view.box.scrollTop - 60);
    await view.frame();

    await view.settle();
    expect(view.box.gap).toBe(0);
  });

  test("lets go when a finger drags the view up", async () => {
    const view = await openConversation(2_000);
    const readingTop = view.box.scrollTop - 250;

    view.box.el?.dispatchEvent(new Event("touchstart"));
    view.box.scrollTo(readingTop);
    await view.frame();
    view.box.el?.dispatchEvent(new Event("touchend"));
    view.box.contentHeight += 300;
    await view.resize();
    await view.settle();

    expect(view.box.scrollTop).toBe(readingTop);
    expect(view.showsAtBottom()).toBe(false);
  });
});
