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

    await view.settle();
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

    await view.settle();
    expect(view.box.gap).toBe(0);
    expect(view.showsAtBottom()).toBe(true);
  });

  test("lets a reader who scrolls up keep their place while content keeps growing", async () => {
    const view = await openConversation(2_000);
    const readingTop = view.box.scrollTop - 120;

    view.wheelTo(readingTop);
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
    view.wheelTo(readingTop);
    await view.frame();
    await view.resize();
    await view.frame();

    expect(view.box.scrollTop).toBe(readingTop);
    expect(view.showsAtBottom()).toBe(false);
  });
});

describe("useStickToBottom when the view itself resizes", () => {
  test("stays pinned and follows the new bottom when the dock grows under a pinned reader", async () => {
    const view = await openConversation(2_000);

    view.box.viewport -= 180;
    view.box.layout();
    await view.resize();
    await view.frame();
    await view.frame();

    await view.settle();
    expect(view.box.gap).toBe(0);
    expect(view.showsAtBottom()).toBe(true);

    view.box.contentHeight += 300;
    await view.resize();
    await view.frame();

    await view.settle();
    expect(view.box.gap).toBe(0);
    expect(view.showsAtBottom()).toBe(true);
  });

  test("follows again when the dock grows under a reader that collapsing content left at the end", async () => {
    const view = await openConversation(2_000);
    view.wheelTo(view.box.scrollTop - 100);
    await view.frame();
    view.box.contentHeight -= 100;
    view.box.layout();
    await view.frame();
    await view.resize();
    await view.settle();
    expect(view.box.gap).toBe(0);

    view.box.viewport -= 180;
    view.box.layout();
    await view.resize();
    await view.frame();
    view.box.contentHeight += 300;
    await view.resize();
    await view.frame();

    await view.settle();
    expect(view.box.gap).toBe(0);
    expect(view.showsAtBottom()).toBe(true);
  });

  test("keeps a reader who scrolled up in place when the dock grows", async () => {
    const view = await openConversation(2_000);
    const readingTop = view.box.scrollTop - 400;
    view.wheelTo(readingTop);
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
    view.wheelTo(0);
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

    await view.settle();
    expect(view.box.gap).toBe(0);
  });
});

describe("useStickToBottom when content grows under a pinned reader", () => {
  test("eases to the new bottom over several frames instead of snapping", async () => {
    const view = await openConversation(2_000);
    const start = view.box.scrollTop;

    view.box.contentHeight += 400;
    await view.resize();
    expect(view.box.scrollTop).toBe(start);

    const tops = [start];
    for (let frame = 0; frame < 40 && view.box.gap > 0; frame += 1) {
      await view.frame();
      tops.push(view.box.scrollTop);
    }
    const moves = tops.slice(1).map((top, i) => top - (tops[i] ?? 0));

    expect(view.box.gap).toBe(0);
    expect(moves.every((move) => move >= 0)).toBe(true);
    expect(moves.filter((move) => move > 0).length).toBeGreaterThan(4);
    expect(Math.max(...moves)).toBeLessThan(400 / 2);
    expect(moves.length * 16).toBeLessThanOrEqual(210);
    expect(view.showsAtBottom()).toBe(true);
  });

  test("absorbs streaming growth into a running ease without teleporting mid-flight", async () => {
    const view = await openConversation(2_000);
    view.box.contentHeight += 400;
    await view.resize();
    await view.frame();
    const midFlight = view.box.scrollTop;

    view.box.contentHeight += 48;
    await view.resize();

    expect(view.box.scrollTop).toBe(midFlight);
    await view.settle();
    expect(view.box.gap).toBe(0);
  });

  test("lands at once when content settles right after the conversation opens", async () => {
    const view = await openConversation(2_000, { fresh: true });

    view.box.contentHeight += 400;
    await view.resize();

    expect(view.box.gap).toBe(0);
  });

  test("stays where scroll anchoring moved it instead of pulling back up to ease down", async () => {
    const view = await openConversation(2_000);
    const start = view.box.scrollTop;

    view.box.contentHeight += 400;
    view.box.scrollTo(start + 400);
    await view.resize();
    await view.settle();

    expect(view.box.writes.filter((write) => write.to < write.from)).toEqual([]);
    expect(view.box.scrollTop).toBe(start + 400);
    expect(view.box.gap).toBe(0);
  });

  test("stays where scroll anchoring moved it when the anchoring scroll event arrives first", async () => {
    const view = await openConversation(2_000);
    const start = view.box.scrollTop;

    view.box.contentHeight += 400;
    view.box.scrollTo(start + 400);
    await view.frame();
    await view.resize();
    await view.settle();

    expect(view.box.writes.filter((write) => write.to < write.from)).toEqual([]);
    expect(view.box.gap).toBe(0);
  });

  test("never moves up while a stream grows the end, anchoring nudges it and a block above shrinks", async () => {
    const view = await openConversation(2_000);

    for (let frame = 1; frame <= 30; frame += 1) {
      view.box.contentHeight += [18, 260, 0, 40, 600][frame % 5] ?? 0;
      if (frame % 7 === 0) view.box.scrollTo(view.box.scrollTop + 45);
      if (frame % 9 === 0) view.box.contentHeight -= 30;
      await view.resize();
      await view.frame();
    }
    await view.settle();

    expect(view.box.writes.filter((write) => write.to < write.from)).toEqual([]);
    expect(view.box.gap).toBe(0);
  });

  test("leaves a pinned reader near the end where they scroll down to", async () => {
    const view = await openConversation(2_000);
    view.wheelTo(view.box.scrollTop - 150);
    await view.frame();
    view.wheelTo(view.box.scrollTop + 100);
    await view.frame();
    const readingTop = view.box.scrollTop;
    view.wheelTo(readingTop + 20);
    await view.settle();

    expect(view.box.scrollTop).toBe(readingTop + 20);
  });

  test("lets a reader who wheels up during the ease keep their place", async () => {
    const view = await openConversation(2_000);
    view.box.contentHeight += 600;
    await view.resize();
    await view.frame();
    await view.frame();

    const readingTop = view.box.scrollTop - 3;
    view.box.el?.dispatchEvent(new WheelEvent("wheel", { deltaY: -3 }));
    view.box.scrollTo(readingTop);
    await view.settle();
    view.box.contentHeight += 200;
    await view.resize();
    await view.settle();

    expect(view.box.scrollTop).toBe(readingTop);
    expect(view.showsAtBottom()).toBe(false);
  });
  test("does not pull the view while a finger is on it", async () => {
    const view = await openConversation(2_000);
    const start = view.box.scrollTop;
    view.box.el?.dispatchEvent(new Event("touchstart"));

    view.box.contentHeight += 400;
    await view.resize();
    await view.settle();
    expect(view.box.scrollTop).toBe(start);

    view.box.el?.dispatchEvent(new Event("touchend"));
    view.box.contentHeight += 10;
    await view.resize();
    await view.settle();
    expect(view.box.gap).toBe(0);
  });
});
