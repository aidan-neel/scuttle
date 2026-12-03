import { afterEach, describe, expect, it } from "bun:test";
import { blockedRun, disposeQueuedRun, erroredRunWithQueue } from "../support/queuedRunHarness.ts";
import { waitUntil } from "../support/wait.ts";

afterEach(() => disposeQueuedRun());

describe("a queued message whose provider can't start it", () => {
  it("keeps every message in order when the provider was disabled during the run", async () => {
    const run = await erroredRunWithQueue("One", "Two");
    expect(run.queued()).toEqual(["One", "Two"]);
    expect(run.runCount()).toBe(1);
  });

  it("stays queued when the provider was removed during the run", async () => {
    const run = await blockedRun();
    await run.send("Keep me", "queue");
    run.removeProvider();
    run.finishRun();
    await waitUntil(() => run.status()?.kind === "error");
    expect(run.queued()).toEqual(["Keep me"]);
  });

  it("keeps its id, so an edit begun before the run ended sends only the edited text", async () => {
    const run = await blockedRun();
    await run.send("deploy staging", "queue");
    const editing = run.queuedId("deploy staging");
    await run.setEnabled(false);
    run.finishRun();
    await waitUntil(() => run.status()?.kind === "error");
    expect(run.items().map((item) => item.id)).toEqual([editing]);

    await run.edit(editing, "deploy staging and verify");
    await run.setEnabled(true);
    await run.send("Again");
    await waitUntil(() => run.runCount() === 3 && run.status()?.kind === "idle");
    expect(run.sentPrompts()).toEqual(["First", "Again", "deploy staging and verify"]);
    expect(run.queued()).toEqual([]);
  });

  it("keeps its id when the runtime switch fails", async () => {
    const run = await blockedRun();
    await run.send("One", "queue");
    await run.send("Two", "queue");
    const ids = run.items().map((item) => item.id);
    run.failNextPreparation("no worktree");
    run.finishRun();
    await waitUntil(() => run.status()?.kind === "error");
    expect(run.items().map((item) => item.id)).toEqual(ids);
    expect(run.status()).toEqual({
      kind: "error",
      message: "Could not switch runtime: no worktree",
    });
  });

  it("runs once the provider is back and the thread runs again", async () => {
    const run = await erroredRunWithQueue("One", "Two");
    await run.setEnabled(true);
    await run.send("Again");
    await waitUntil(() => run.runCount() === 4 && run.status()?.kind === "idle");
    expect(run.queued()).toEqual([]);
    expect(run.sentPrompts()).toEqual(["First", "Again", "One", "Two"]);
  });
});
