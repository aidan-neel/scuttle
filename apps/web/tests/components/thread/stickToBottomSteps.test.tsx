import { describe, expect, test } from "bun:test";
import { installStickToBottomDom, openConversation } from "../../support/stickToBottomHarness.tsx";

installStickToBottomDom();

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

describe("useStickToBottom when a shrinking composer grows the view as rows above the end shrink", () => {
  test("carries the composer step once, from the offset before layout clamped it", async () => {
    const view = await openConversation(2_000);
    let endRowTopPx = 1_900;
    const endRow = document.createElement("div");
    endRow.getBoundingClientRect = () => new DOMRect(0, endRowTopPx - view.box.scrollTop, 0, 100);
    view.box.content?.append(endRow);
    await view.resize();

    view.box.viewport += 22;
    view.box.contentHeight += 8;
    endRowTopPx -= 6;
    await view.resize();

    expect(view.box.gap).toBe(0);
  });
});
