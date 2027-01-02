import { describe, expect, test } from "bun:test";
import {
  all,
  ASK,
  CHAT,
  GOAL,
  installCaptainsIntegration,
  PLAIN,
  posts,
  ROOK,
  showConversation,
  showDrive,
  text,
  world,
} from "./support/captainsIntegrationHarness.tsx";
import { TEST_MODEL, TEST_TIME } from "./support/workspaceFixtures.ts";

installCaptainsIntegration();

describe("composer commands", () => {
  test("/side starts a side chat and shows it", async () => {
    world.routes["POST /api/threads/rook/side-chat"] = () => CHAT;
    const view = await showConversation();
    expect(await view.submit("/side Why batch?")).toEqual({ kind: "started" });
    expect(posts()[0]?.body).toEqual({ prompt: "Why batch?" });
    expect(view.bench().paneOpen).toBe(true);
    expect(text()).toContain("It saves a round trip.");
  });

  test("/fork and /fork-summary open the new thread", async () => {
    world.routes["POST /api/threads/rook/fork"] = () => PLAIN;
    const view = await showConversation();
    await view.submit("/fork Try another way");
    await view.submit("/fork-summary");
    expect(posts().map(({ body }) => body)).toEqual([
      { kind: "fork", prompt: "Try another way" },
      { kind: "fork_summary" },
    ]);
    expect(world.pathname()).toBe("/threads/plain");
  });

  test("/goal creates a goal and opens Goals", async () => {
    world.routes["POST /api/threads/rook/goals"] = () => GOAL;
    const view = await showConversation();
    await view.submit("/goal bundle_kb < 200kb Smaller bundle");
    expect(posts()[0]?.body).toMatchObject({
      key: "bundle_kb",
      kind: "metric",
      direction: "lower",
      targetValue: 200,
      unit: "kb",
    });
    expect(view.bench().tabs.state.top.activeId).toContain("goals");
  });

  test("/swarm asks for the budget before anything runs", async () => {
    const swarm = {
      id: "swarm-1",
      captainThreadId: ROOK.id,
      goalId: null,
      proposalAskId: ASK.id,
      status: "proposed",
      crewThreadIds: [],
      pattern: "build",
      title: "Add tests",
      brief: "Add tests",
      plannedWorkers: 2,
      maxBudgetUsd: 5,
      maxTurnsPerWorker: 12,
      models: [TEST_MODEL],
      createdAt: TEST_TIME,
      updatedAt: TEST_TIME,
    };
    const view = await showConversation();
    world.routes["POST /api/threads/rook/swarms"] = () => swarm;
    world.routes["GET /api/threads/rook/asks"] = () => [ASK];
    await view.submit("/swarm build --workers 2 --budget 5 Add tests");
    expect(posts()[0]?.body).toEqual({
      pattern: "build",
      title: "Add tests",
      brief: "Add tests",
      plannedWorkers: 2,
      maxBudgetUsd: 5,
      maxTurnsPerWorker: 12,
      models: [TEST_MODEL],
    });
    expect(view.bench().openAskId).toBe(ASK.id);
  });

  test("other messages go to the thread as usual", async () => {
    const view = await showConversation();
    expect(await view.submit("/sidebar is broken")).toBeNull();
    expect(await view.submit("Ship it")).toBeNull();
    expect(await view.submit("/goal")).toEqual({ kind: "failed" });
    expect(view.errors).toHaveLength(1);
    expect(posts()).toEqual([]);
  });
});

describe("/drive", () => {
  test("skips revisions and shows a single new-file action for an empty Drive", async () => {
    world.routes["GET /api/drive/captain/plain/entries?recursive=1"] = () => ({ tree: [] });
    await showDrive(PLAIN.id, "");
    expect(text()).toContain("No files yet");
    expect(all("button").filter((b) => b.textContent === "New file")).toHaveLength(1);
    expect(world.calls.some(({ path }) => path.endsWith("/revisions"))).toBe(false);
  });
  test("opens a Captain's Drive", async () => {
    world.routes["GET /api/drive/captain/rook/revisions"] = () => [];
    await showDrive(ROOK.id, "pages/launch-plan.md");
    expect(all("h1")[0]?.textContent).toBe("Drive");
    expect(text()).toContain("AGENTS.md");
    expect(text()).toContain("Ship on Tuesday");
  });
});
