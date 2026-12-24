import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { ModelSelection } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import type { DelegateTaskMcpInput } from "../../src/mcp/delegateTaskArgs.ts";
import { ProviderQuotaError } from "../../src/providers/quotaError.ts";
import { assembleAgentDelta } from "../../src/services/agent/agentDelta.ts";
import { type CrewHarness, makeCrewHarness, until } from "../support/crewHarness.ts";

const seat = (providerId: "claude" | "codex" | "antigravity", model: string): ModelSelection => ({
  providerId: ProviderId.make(providerId),
  providerKind: providerId,
  model,
  effort: "high",
});
const SONNET = seat("claude", "claude-sonnet-5-6");
const OPUS = seat("claude", "claude-opus-5-6");
const SOL = seat("codex", "gpt-6.2-sol");
const TASK = "Build";
const WEEKLY = "OpenCode Go weekly usage limit reached";

describe("a worker whose provider runs out of quota", () => {
  let crew: CrewHarness;
  beforeEach(async () => {
    crew = await makeCrewHarness({}, { projectKind: "plain-folder" });
    crew.useStack({ medium: SONNET, high: SOL, ultra: OPUS });
  });
  afterEach(() => crew.dispose());

  const delegate = async (input: Partial<DelegateTaskMcpInput> = {}) => {
    const result = await crew.mcp.delegateTask(crew.captain, {
      title: TASK,
      brief: "Build it",
      runtime: "local",
      ...input,
    });
    await crew.started(TASK);
    return result;
  };
  const worker = () => crew.workers()[0]!;
  const runOutOfQuota = (reason = WEEKLY) => crew.failWith(TASK, new ProviderQuotaError(reason));
  const settled = () => until(() => crew.active() === 0);
  const workerInputs = () => crew.inputs.filter((input) => input.prompt.includes(`: ${TASK}`));
  const modelsRun = () => workerInputs().map((input) => input.model);
  const captainDelta = () =>
    assembleAgentDelta({
      db: crew.db,
      agentId: crew.agent.id,
      parentThreadId: crew.agent.primaryThreadId,
      profileHash: "hash",
    }).header;

  it("sends the same brief to the next seat and finishes there", async () => {
    await delegate();
    runOutOfQuota();
    await crew.started(TASK);

    expect(worker()).toMatchObject({
      status: "running",
      modelSelection: { providerId: "codex", model: SOL.model },
      modelFallback: {
        size: "medium",
        ruledOut: [{ providerId: "claude", model: SONNET.model, reason: WEEKLY }],
      },
    });
    const [first, second] = workerInputs();
    expect(second?.prompt.split("Build it")).toHaveLength(first!.prompt.split("Build it").length);
    expect(second?.providerSessionId).toBeUndefined();

    crew.finish(TASK);
    await settled();
    expect(worker()).toMatchObject({ status: "completed", resultSummary: `${TASK} report` });
    expect(modelsRun()).toEqual([SONNET.model, SOL.model]);
  });

  it("tells the lead which model it left, why, and which one runs now", async () => {
    const { delegationId } = await delegate();
    runOutOfQuota();
    await crew.started(TASK);
    const message = `Moved to ${SOL.model} (codex), because Scuttle ruled out ${SONNET.model} (claude): ${WEEKLY}`;

    const status = await crew.mcp.getTaskStatus(crew.captain, { delegationId });
    expect(status).toMatchObject({
      model: SOL.model,
      warnings: [{ code: "quota_fallback", message }],
    });
    expect(captainDelta()).toContain(message);

    crew.db.run("UPDATE agent_delegations SET status = 'completed', completed_at = created_at");
    expect(captainDelta()).toContain(message);
  });

  it("tries each seat once, then fails with every reason", async () => {
    await delegate();
    for (const reason of ["Weekly limit", "Credits used up", "Monthly limit"]) {
      await crew.started(TASK);
      runOutOfQuota(reason);
    }
    await settled();

    expect(modelsRun()).toEqual([SONNET.model, SOL.model, OPUS.model]);
    expect(worker().status).toBe("failed");
    expect(worker().resultSummary).toBe(
      `Out of quota. No model could run it. ${SONNET.model} (claude): Weekly limit; ${SOL.model} (codex): Credits used up; ${OPUS.model} (claude): Monthly limit`,
    );
  });

  it("passes over a seat whose provider is disabled and says so", async () => {
    await delegate();
    crew.db.run("UPDATE provider_configs SET enabled = 0 WHERE id = 'codex'");
    runOutOfQuota();
    await crew.started(TASK);

    expect(modelsRun()).toEqual([SONNET.model, OPUS.model]);
    expect(worker().modelFallback?.ruledOut[1]).toMatchObject({
      model: SOL.model,
      reason: expect.stringContaining("disabled"),
    });
  });

  it("does not run a seat that shares the model that ran out", async () => {
    crew.useStack({ medium: SONNET, high: { ...SONNET, effort: "low" } });
    await delegate();
    runOutOfQuota();
    await settled();

    expect(modelsRun()).toEqual([SONNET.model]);
    expect(worker().status).toBe("failed");
  });

  it("keeps the effort the lead asked for", async () => {
    await delegate({ effort: "low" });
    runOutOfQuota();
    await crew.started(TASK);

    expect(worker().modelSelection).toMatchObject({ model: SOL.model, effort: "low" });
  });

  it("fails a worker on an explicitly named model with a clear message", async () => {
    await delegate({ providerId: "claude", model: SONNET.model });
    runOutOfQuota();
    await settled();

    expect(modelsRun()).toEqual([SONNET.model]);
    expect(worker().status).toBe("failed");
    expect(worker().resultSummary).toContain(`${SONNET.model} (claude): ${WEEKLY}`);
    expect(worker().resultSummary).toContain("Delegate it again with a providerId and model");
  });

  it("does not switch once the worker has used a tool", async () => {
    await delegate();
    crew.step(TASK);
    runOutOfQuota();
    await settled();

    expect(modelsRun()).toEqual([SONNET.model]);
    expect(worker()).toMatchObject({ status: "failed", resultSummary: WEEKLY });
  });

  it("does not switch for a failure that is not about quota", async () => {
    await delegate();
    crew.failWith(TASK, new Error("Rate limit exceeded"));
    await settled();

    expect(modelsRun()).toEqual([SONNET.model]);
    expect(worker()).toMatchObject({ status: "failed", resultSummary: "Rate limit exceeded" });
    expect(worker().modelFallback?.ruledOut).toEqual([]);
  });

  it("does not start another model for a worker canceled as its quota ran out", async () => {
    const { delegationId } = await delegate();
    runOutOfQuota();
    await crew.run(crew.agents.cancelDelegationById(worker().id));
    await until(async () => {
      const status = await crew.mcp.getTaskStatus(crew.captain, { delegationId });
      return status.status === "canceled";
    });

    expect(worker().status).toBe("canceled");
    expect(modelsRun()).toEqual([SONNET.model]);
  });

  it("falls back for a REST dispatch that only names a role", async () => {
    await crew.run(
      crew.agents.delegateTask(crew.agent.id, {
        role: "medium",
        kind: "task",
        title: TASK,
        brief: "Build it",
        runtime: "local",
      }),
    );
    await crew.started(TASK);
    runOutOfQuota();
    await crew.started(TASK);

    expect(modelsRun()).toEqual([SONNET.model, SOL.model]);
  });
});
