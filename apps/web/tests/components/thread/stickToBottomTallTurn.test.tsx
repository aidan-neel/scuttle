import { describe, expect, test } from "bun:test";
import { installStickToBottomDom, makeTurn } from "../../support/stickToBottomHarness.tsx";
import { openTurnList } from "../../support/turnListHarness.tsx";

installStickToBottomDom();

const HEIGHTS = { "turn-1": 200, "turn-2": 1_700, "turn-3": 120 };
const opened = makeTurn("turn-1");
const tallReply = makeTurn("turn-2");

/** Sends a prompt whose reply is taller than the view, and waits for it to finish at the end. */
const readTallReply = async () => {
  const view = await openTurnList([opened], HEIGHTS);
  await view.setTurns([opened, makeTurn("turn-2", "running")]);
  await view.setTurns([opened, tallReply]);
  await view.relevancePass();
  expect(view.box.gap).toBe(0);
  expect(view.showsAtBottom()).toBe(true);
  return view;
};

describe("useStickToBottom when the reader sends after a reply taller than the view", () => {
  test("keeps the reply that loses the anchor rendering eagerly", async () => {
    const view = await readTallReply();

    await view.setTurns([opened, tallReply, makeTurn("turn-3", "running")]);

    expect(view.articleClass("turn-2")).not.toContain("content-visibility");
  });

  test("anchors the new prompt in view with no jump back and no Scroll to end", async () => {
    const view = await readTallReply();
    const tops = [view.box.scrollTop];
    const step = async (run: () => Promise<void>) => {
      await run();
      tops.push(view.box.scrollTop);
    };

    await step(() => view.setTurns([opened, tallReply, makeTurn("optimistic:3", "running")]));
    await step(() => view.setTurns([opened, tallReply, makeTurn("turn-3", "running")]));
    await step(view.frame);
    await step(view.relevancePass);
    await step(view.frame);

    expect(tops).toEqual([...tops].sort((a, b) => a - b));
    expect(view.box.gap).toBe(0);
    expect(view.showsAtBottom()).toBe(true);
    expect(view.turnTop("turn-3")).toBeGreaterThanOrEqual(0);
    expect(view.turnTop("turn-3")).toBeLessThan(view.box.viewport / 2);
  });
});
