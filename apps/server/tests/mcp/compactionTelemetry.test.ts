import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { makeClaudeCompactionTracker } from "../../src/providers/claudeCompaction.ts";
import { type CrewHarness, makeCrewHarness, until } from "../support/crewHarness.ts";

describe("compaction time in scuttle_task_status", () => {
  let crew: CrewHarness;
  beforeEach(async () => {
    crew = await makeCrewHarness();
  });
  afterEach(() => crew.dispose());

  it("shows a running compaction, then its count and duration once the worker settles", async () => {
    const compacting = Promise.withResolvers<void>();
    spyOn(claudeAdapter, "runTurn").mockImplementation(async (input) => {
      let clock = 0;
      const tracker = makeClaudeCompactionTracker(input.emit, () => clock);
      const system = (event: Record<string, unknown>) =>
        tracker.handleSystemEvent({ type: "system", ...event });
      system({ subtype: "status", status: "compacting" });
      await compacting.promise;
      clock = 42_000;
      system({ subtype: "compact_boundary", compact_metadata: { pre_tokens: 160_000 } });
      return { finalText: "Done." };
    });
    const { delegationId } = await crew.mcp.delegateTask(crew.captain, {
      title: "Long task",
      brief: "Work",
      runtime: "local",
      providerId: "claude",
      model: "claude-sonnet-5-5",
    });
    const status = async () => crew.mcp.getTaskStatus(crew.captain, { delegationId });

    await until(async () => (await status()).currentActivity?.startsWith("Compacting") === true);
    const running = await status();
    expect(running.currentActivity).toBe("Compacting context (0 tool calls so far in this turn)");
    expect(running.telemetry).toMatchObject({ scope: "running", toolCalls: 0, compactionCount: 1 });

    compacting.resolve();
    await until(async () => (await status()).status === "completed");
    await until(async () => (await status()).telemetry?.scope === "latestRun");
    expect((await status()).telemetry).toMatchObject({
      compactionCount: 1,
      compactionDurationMs: 42_000,
    });
  });
});
