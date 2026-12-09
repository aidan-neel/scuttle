import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { CONTEXT_BREAKDOWN_KEYS, type TurnUsage } from "@scuttle/contracts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { type CrewHarness, makeCrewHarness, until } from "../support/crewHarness.ts";

describe("context breakdown in scuttle_task_status", () => {
  let crew: CrewHarness;
  beforeEach(async () => {
    crew = await makeCrewHarness();
  });
  afterEach(() => crew.dispose());

  it("reports the worker's seven-category breakdown once the provider reports usage", async () => {
    const usage: TurnUsage = {
      inputTokens: 2,
      cacheReadTokens: 18_000,
      outputTokens: 60,
      startContextTokens: 16_000,
    };
    spyOn(claudeAdapter, "runTurn").mockImplementation(async (input) => {
      input.emit({ kind: "usage", usage });
      return { finalText: "Done.", usage };
    });
    const { delegationId } = await crew.mcp.delegateTask(crew.captain, {
      title: "Measured task",
      brief: "Work",
      runtime: "local",
      providerId: "claude",
      model: "claude-sonnet-5-5",
    });
    const status = async () => crew.mcp.getTaskStatus(crew.captain, { delegationId });

    await until(async () => (await status()).status === "completed");
    const { contextBreakdown } = await status();

    expect(contextBreakdown).toBeDefined();
    expect(Object.keys(contextBreakdown ?? {}).toSorted()).toEqual(
      [...CONTEXT_BREAKDOWN_KEYS].toSorted(),
    );
    const total = CONTEXT_BREAKDOWN_KEYS.reduce(
      (sum, key) => sum + (contextBreakdown?.[key] ?? 0),
      0,
    );
    expect(total).toBe(18_062);
  });

  it("leaves the field out before the worker has reported usage", async () => {
    spyOn(claudeAdapter, "runTurn").mockImplementation(async () => ({ finalText: "Done." }));
    const { delegationId } = await crew.mcp.delegateTask(crew.captain, {
      title: "Unmeasured task",
      brief: "Work",
      runtime: "local",
      providerId: "claude",
      model: "claude-sonnet-5-5",
    });

    await until(
      async () =>
        (await crew.mcp.getTaskStatus(crew.captain, { delegationId })).status === "completed",
    );

    expect(await crew.mcp.getTaskStatus(crew.captain, { delegationId })).not.toHaveProperty(
      "contextBreakdown",
    );
  });
});
