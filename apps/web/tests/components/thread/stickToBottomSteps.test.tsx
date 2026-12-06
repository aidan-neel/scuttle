import { describe, expect, test } from "bun:test";
import { installStickToBottomDom, openConversation } from "../../support/stickToBottomHarness.tsx";

installStickToBottomDom();

const ROOM_PX = 200;

describe("useStickToBottom when a height engine reports a painted step", () => {
  test("carries a composer step that shrinks the view in the frame it paints", async () => {
    const view = await openConversation(2_000);
    const top = view.box.scrollTop;

    view.box.viewport -= 24;
    await view.stepped();

    expect(view.box.scrollTop).toBe(top + 24);
    expect(view.box.gap).toBe(0);
  });

  test("carries a composer step that grows the view in the frame it paints", async () => {
    const view = await openConversation(2_000);
    const top = view.box.scrollTop;

    view.box.viewport += 24;
    await view.stepped();

    expect(view.box.scrollTop).toBe(top - 24);
    expect(view.box.gap).toBe(0);
  });
});

describe("useStickToBottom when an anchored reserve reaches past the room under the content", () => {
  test("keeps the room when a new prompt's reserve lands, instead of spending it on growth that is not content", async () => {
    const view = await openConversation(2_000);
    const release = await view.holdEnd();
    view.box.contentHeight -= ROOM_PX;
    await view.resize();
    release();
    await view.settle();
    expect(view.box.content?.style.paddingBottom).toBe(`${ROOM_PX}px`);

    view.box.reserveEnd = view.box.contentHeight + 540;
    await view.resize();

    expect(view.box.content?.style.paddingBottom).toBe(`${ROOM_PX}px`);
  });
});
