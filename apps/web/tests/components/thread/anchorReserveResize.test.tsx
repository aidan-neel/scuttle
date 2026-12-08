import { describe, expect, test } from "bun:test";
import { computeAnchoredTurnMinHeight } from "../../../src/components/thread/pinRules.ts";
import { installStickToBottomDom, makeTurn } from "../../support/stickToBottomHarness.tsx";
import { openTurnList } from "../../support/turnListHarness.tsx";

installStickToBottomDom();

const HEIGHTS = { "turn-1": 200, "turn-2": 120 };

const anchoredGroup = (view: Awaited<ReturnType<typeof openTurnList>>) =>
  view.article("turn-2")?.closest<HTMLElement>("[data-turn-group]") ?? null;

describe("useStickToBottom sizing the anchored turn's reserve", () => {
  test("writes the reserve as the group's own min-height and follows the view as it resizes", async () => {
    const view = await openTurnList([makeTurn("turn-1"), makeTurn("turn-2", "running")], HEIGHTS);
    const group = anchoredGroup(view);
    const startPx = view.box.viewport;

    expect(group?.style.minHeight).toBe(`${computeAnchoredTurnMinHeight(startPx)}px`);
    expect(group?.getAttribute("style")).not.toContain("--");

    view.box.viewport = startPx - 200;
    await view.frame();

    expect(group?.style.minHeight).toBe(`${computeAnchoredTurnMinHeight(startPx - 200)}px`);
  });

  test("clears the reserve once the turn is no longer anchored", async () => {
    const view = await openTurnList([makeTurn("turn-1"), makeTurn("turn-2", "running")], HEIGHTS);
    const group = anchoredGroup(view);

    await view.setTurns([makeTurn("turn-1"), makeTurn("turn-2"), makeTurn("turn-3", "running")]);

    expect(group?.isConnected).toBe(true);
    expect(group?.style.minHeight).toBe("");
  });
});
