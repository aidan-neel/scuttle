import { describe, expect, test } from "bun:test";
import { markFollowedRow } from "../../../src/components/thread/endRoom.ts";
import { installStickToBottomDom, openConversation } from "../../support/stickToBottomHarness.tsx";

installStickToBottomDom();

const BASE_PX = 2_000;
const ROSTER_PX = 200;

type View = Awaited<ReturnType<typeof openConversation>>;

interface FollowedRow {
  readonly el: HTMLDivElement;
  heightPx: number;
}

const roomOf = (view: View) => view.box.content?.style.paddingBottom ?? "";

const roomPxOf = (view: View) => Number.parseFloat(roomOf(view)) || 0;

const followRow = async (view: View) => {
  const content = view.box.content;
  if (content === null) throw new Error("The conversation has no content box");
  const row: FollowedRow = { el: document.createElement("div"), heightPx: 0 };
  row.el.getBoundingClientRect = () => new DOMRect(0, 0, 0, row.heightPx);
  markFollowedRow(row.el);
  content.append(row.el);
  await view.settle();

  return row;
};

/** The row takes `heightPx` in the transcript's `flowPx`, the way its open roster lays out. */
const resizeRow = async (
  view: View,
  row: FollowedRow,
  heightPx: number,
  flowPx: number = BASE_PX,
) => {
  row.heightPx = heightPx;
  view.box.contentHeight = flowPx + heightPx;
  view.box.layout();
  await view.resize();
  await view.settle();
};

/** The roster leaves: the row holds its place, gives its height back, and the room lands. */
const collapseRow = async (view: View, row: FollowedRow) => {
  const release = await view.holdEnd();
  row.heightPx = 0;
  view.box.contentHeight = BASE_PX;
  view.box.layout();
  release();
  await view.settle();
  // A browser's resize observer reports the padding the room wrote under the content.
  await view.resize();
  await view.settle();
};

describe("useStickToBottom when a live crew row opens and closes", () => {
  test("spends the room its own collapse left once the row opens again, keeping the view still", async () => {
    const view = await openConversation(BASE_PX);
    const row = await followRow(view);
    await resizeRow(view, row, ROSTER_PX);
    const top = view.box.scrollTop;

    await collapseRow(view, row);
    expect(roomOf(view)).toBe(`${ROSTER_PX}px`);
    expect(view.box.scrollTop).toBe(top);

    await resizeRow(view, row, ROSTER_PX);

    expect(roomOf(view)).toBe("");
    expect(view.box.scrollTop).toBe(top);
    expect(view.box.extent).toBe(BASE_PX + ROSTER_PX);
    expect(view.showsAtBottom()).toBe(true);
  });

  test("never piles up room when the row is opened and closed over and over", async () => {
    const view = await openConversation(BASE_PX);
    const row = await followRow(view);
    await resizeRow(view, row, ROSTER_PX);
    const top = view.box.scrollTop;
    const cycles: Array<{ readonly opened: number; readonly closed: number }> = [];

    for (const _ of [1, 2, 3]) {
      await collapseRow(view, row);
      const closed = roomPxOf(view);
      await resizeRow(view, row, ROSTER_PX);
      cycles.push({ opened: roomPxOf(view), closed });
    }

    expect(cycles).toEqual([
      { opened: 0, closed: ROSTER_PX },
      { opened: 0, closed: ROSTER_PX },
      { opened: 0, closed: ROSTER_PX },
    ]);
    expect(view.box.scrollTop).toBe(top);
    expect(view.box.extent).toBe(BASE_PX + ROSTER_PX);
    expect(view.box.gap).toBe(0);
    expect(view.showsAtBottom()).toBe(true);
  });

  test("keeps room a box that leaves below the collapsed row gave back", async () => {
    const view = await openConversation(BASE_PX);
    const row = await followRow(view);
    await resizeRow(view, row, ROSTER_PX);
    const top = view.box.scrollTop;
    await collapseRow(view, row);

    const release = await view.holdEnd();
    view.box.contentHeight = BASE_PX - 100;
    view.box.layout();
    release();
    await view.settle();
    await view.resize();
    await view.settle();
    expect(roomOf(view)).toBe(`${ROSTER_PX + 100}px`);

    await resizeRow(view, row, ROSTER_PX, BASE_PX - 100);

    expect(roomOf(view)).toBe("100px");
    expect(view.box.scrollTop).toBe(top);
    expect(view.box.extent).toBe(BASE_PX - 100 + ROSTER_PX + 100);
    expect(view.box.gap).toBe(0);
  });
});
