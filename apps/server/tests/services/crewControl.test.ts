import { afterEach, describe, expect, it } from "bun:test";
import type { AgentDelegation } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { exhaustedCrewBudget, readWorkerUsage } from "../../src/services/agent/agentBudget.ts";
import { STEER_PREFIX } from "../../src/services/agent/agentCrewControl.ts";
import { readDelegationByDelegationId } from "../../src/services/agent/agentWorkStore.ts";
import { estimateCostUsd } from "../../src/services/usage/pricing.ts";
import { type CrewHarness, makeCrewHarness, until } from "../support/crewHarness.ts";

let crew: CrewHarness;
afterEach(() => crew.dispose());

const statusOf = (worker: AgentDelegation) =>
  readDelegationByDelegationId(crew.db, worker.id)?.status;

const running = async (worker: AgentDelegation) => {
  await crew.started(worker.title);
  await until(async () =>
    (await crew.turns(worker.childThreadId)).some((turn) => turn.status === "running"),
  );
};

const rejection = async (effect: Effect.Effect<unknown, { readonly message: string }>) => {
  const result = await crew.run(Effect.result(effect));
  if (result._tag === "Success") throw new Error("Expected the call to be rejected.");
  return result.failure.message;
};

describe("stopping a thread", () => {
  it("cancels every worker under it at any depth and does not wake it", async () => {
    crew = await makeCrewHarness();
    const lead = await crew.delegate("Lead");
    await running(lead);
    const nested = await crew.run(
      crew.agents.delegateFromThread(lead.childThreadId, {
        role: "small",
        kind: "task",
        title: "Nested",
        brief: "Nested",
        runtime: "local",
      }),
    );
    await running(nested);

    const stopped = await crew.run(crew.agents.stopThread(crew.agent.primaryThreadId));

    expect(stopped.map((worker) => worker.title).sort()).toEqual(["Lead", "Nested"]);
    expect(statusOf(lead)).toBe("canceled");
    expect(statusOf(nested)).toBe("canceled");
    await Bun.sleep(100);
    expect(await crew.wakeups()).toHaveLength(0);
    expect(await crew.wakeups(lead.childThreadId)).toHaveLength(0);
    expect(statusOf(lead)).toBe("canceled");
  });
});

describe("stopping a worker mid-turn", () => {
  it("records the interrupted turn's full usage in performance and crew budgets", async () => {
    crew = await makeCrewHarness();
    const worker = await crew.delegate("Spender");
    await running(worker);
    const firstCall = {
      inputTokens: 2_000,
      outputTokens: 500,
      cacheReadTokens: 100_000,
      cacheCreationTokens: 40_000,
    };
    const lastCall = { inputTokens: 1_000, outputTokens: 2_000, cacheReadTokens: 124_000 };
    const turnTotals = {
      inputTokens: 3_000,
      outputTokens: 2_500,
      cacheReadTokens: 224_000,
      cacheCreationTokens: 40_000,
    };
    crew.emit("Spender", { kind: "session", providerSessionId: "s1" });
    crew.emit("Spender", { kind: "usage", usage: firstCall, turnTotals: firstCall });
    crew.emit("Spender", {
      kind: "usage",
      usage: lastCall,
      turnTotals,
    });

    await crew.run(crew.agents.stopThread(crew.agent.primaryThreadId));
    await until(async () =>
      (await crew.turns(worker.childThreadId)).some((turn) => turn.status === "interrupted"),
    );

    const [turn] = await crew.turns(worker.childThreadId);
    if (!turn) throw new Error("Missing interrupted worker turn");

    const expected = estimateCostUsd(turn.modelSelection.model, {
      ...turnTotals,
      cacheWriteTokens: turnTotals.cacheCreationTokens,
    });
    expect(expected).toBeGreaterThan(0);
    expect(turn.costUsd).toBeCloseTo(expected, 6);
    const performance = crew.db
      .query(
        `SELECT cost_usd, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens
         FROM model_performance_runs WHERE turn_id = ?`,
      )
      .all(turn.id);
    expect(performance).toEqual([
      {
        cost_usd: turn.costUsd,
        input_tokens: turnTotals.inputTokens,
        output_tokens: turnTotals.outputTokens,
        cache_read_tokens: turnTotals.cacheReadTokens,
        cache_write_tokens: turnTotals.cacheCreationTokens,
      },
    ]);
    expect(readWorkerUsage(crew.db, worker.childThreadId).costUsd).toBeCloseTo(expected, 6);
    expect(
      exhaustedCrewBudget(crew.db, crew.agent.primaryThreadId, { crewMaxCostUsd: expected }),
    ).toContain("crew cap");
    expect(
      crew.db
        .query<{ readonly cost_session_usd: number }, [string]>(
          "SELECT cost_session_usd FROM threads WHERE id = ?",
        )
        .get(worker.childThreadId)?.cost_session_usd,
    ).toBeCloseTo(expected, 6);
  });
});

describe("worker budgets", () => {
  it("stop a worker the moment it goes past its turn budget", async () => {
    crew = await makeCrewHarness({}, { crewLimits: { workerMaxTurns: 3 } });
    const busy = await crew.delegate("Busy");
    await running(busy);
    crew.step("Busy", 3);
    await Bun.sleep(50);
    expect(statusOf(busy)).toBe("running");

    crew.step("Busy");
    await until(() => statusOf(busy) === "failed");
    expect(readDelegationByDelegationId(crew.db, busy.id)?.resultSummary).toContain(
      "went past its budget of 3 turns",
    );
    await until(async () => (await crew.wakeups()).length === 1);
  });

  it("keep a worker stopped for its budget stopped while its own workers wind down", async () => {
    crew = await makeCrewHarness({}, { crewLimits: { workerMaxTurns: 1 } });
    const lead = await crew.delegate("Lead");
    await running(lead);
    const nested = await crew.run(
      crew.agents.delegateFromThread(lead.childThreadId, {
        role: "small",
        kind: "task",
        title: "Nested",
        brief: "Nested",
        runtime: "local",
      }),
    );
    await running(nested);

    crew.step("Lead", 2);
    await until(() => statusOf(lead) === "failed");
    expect(statusOf(nested)).toBe("canceled");
    await until(async () => (await crew.wakeups()).length === 1);
    await Bun.sleep(100);
    expect(await crew.wakeups(lead.childThreadId)).toHaveLength(0);
    expect(statusOf(lead)).toBe("failed");
  });

  it("refuse to steer or message a worker that spent its budget", async () => {
    crew = await makeCrewHarness({}, { crewLimits: { workerMaxCostUsd: 1 } });
    const spender = await crew.delegate("Spender");
    await running(spender);
    const spend = () =>
      crew.db.query("UPDATE turns SET cost_usd = 2 WHERE thread_id = ?").run(spender.childThreadId);

    spend();
    expect(await rejection(crew.agents.steerDelegation(spender.id, "Hurry."))).toContain(
      "spent $2.00 of its $1.00 budget",
    );

    crew.finish("Spender");
    await until(() => statusOf(spender) === "completed");
    spend();
    expect(await rejection(crew.agents.messageDelegation(spender.id, "One more."))).toContain(
      "spent $2.00 of its $1.00 budget",
    );
  });
});

describe("steering a worker", () => {
  it("stops the running turn and starts one with the message, kept in the worker's transcript", async () => {
    crew = await makeCrewHarness();
    const worker = await crew.delegate("Steady");
    await running(worker);
    const [first] = await crew.turns(worker.childThreadId);
    const release = crew.holdTurns();

    const result = await crew.run(crew.agents.steerDelegation(worker.id, "Skip the cache."));

    const steer = `${STEER_PREFIX}\n\nSkip the cache.`;
    await until(() => crew.prompts.some((prompt) => prompt.includes(steer)));
    const turns = await crew.turns(worker.childThreadId);
    expect(turns.map((turn) => [turn.id, turn.status])).toEqual([
      [first!.id, "interrupted"],
      [result.turnId, "running"],
    ]);
    expect(turns[1]).toMatchObject({ origin: "agent", userMessage: steer });
    expect(statusOf(worker)).toBe("running");
    expect(await crew.wakeups()).toHaveLength(0);

    release();
    await until(() => statusOf(worker) === "completed");
  });

  it("reports a new-turn delivery and counts the stopped turn's spend in the next status", async () => {
    crew = await makeCrewHarness({}, { stopDelayMs: 200 });
    const worker = await crew.delegate("Spender");
    await running(worker);
    const totals = { inputTokens: 200_000, outputTokens: 20_000, cacheReadTokens: 0 };
    crew.emit("Spender", { kind: "session", providerSessionId: "s1" });
    crew.emit("Spender", { kind: "usage", usage: totals, turnTotals: totals });
    const release = crew.holdTurns();

    const steered = await crew.mcp.dispatchExtension(
      "scuttle_task_steer",
      { delegationId: worker.id, message: "Skip the cache." },
      crew.captain,
    );
    const status = await crew.mcp.getTaskStatus(crew.captain, { delegationId: worker.id });

    const [stopped] = await crew.turns(worker.childThreadId);
    const expected = estimateCostUsd(stopped!.modelSelection.model, {
      ...totals,
      cacheWriteTokens: 0,
    });
    expect(expected).toBeGreaterThan(0.01);
    expect(stopped?.status).toBe("interrupted");
    expect(steered.result).toMatchObject({ delivery: "new_turn", status: "running" });
    expect(status.budget?.spentUsd).toBeCloseTo(expected, 2);

    release();
    await until(() => statusOf(worker) === "completed");
  });

  it("points the parent at the right tool when the worker is not running a turn", async () => {
    crew = await makeCrewHarness();
    const worker = await crew.delegate("Steady");
    await running(worker);
    const setStatus = (status: string) =>
      crew.db.query("UPDATE agent_delegations SET status = ? WHERE id = ?").run(status, worker.id);

    const turnCount = async () => (await crew.turns(worker.childThreadId)).length;
    expect(await turnCount()).toBe(1);

    setStatus("waiting_parent");
    expect(await rejection(crew.agents.steerDelegation(worker.id, "x"))).toContain(
      "scuttle_task_answer",
    );
    setStatus("queued");
    expect(await rejection(crew.agents.steerDelegation(worker.id, "x"))).toContain(
      "queued to resume",
    );
    setStatus("running");
    crew.finish("Steady");
    await until(() => statusOf(worker) === "completed");
    expect(await rejection(crew.agents.steerDelegation(worker.id, "x"))).toContain(
      "scuttle_task_message",
    );
    expect(await turnCount()).toBe(1);
  });

  it("refuses to steer a thread with no running turn", async () => {
    crew = await makeCrewHarness();

    expect(
      await rejection(
        crew.threads.steerRun(crew.agent.primaryThreadId, { prompt: "x", origin: "agent" }),
      ),
    ).toBe("This thread has no running turn to steer.");
    expect(await crew.turns()).toEqual([]);
  });
});

describe("crew approvals", () => {
  it("lists a worker's pending approval on the thread that started it", async () => {
    crew = await makeCrewHarness();
    const worker = await crew.delegate("Careful");
    await running(worker);
    const turn = (await crew.turns(worker.childThreadId)).find((t) => t.status === "running")!;
    crew.db
      .query(
        `INSERT INTO approvals (id, thread_id, turn_id, kind, title, options_json, status, created_at)
         VALUES ('approval-1', ?, ?, 'permission', 'Run rm -rf build?', '[]', 'pending', ?)`,
      )
      .run(worker.childThreadId, turn.id, new Date().toISOString());

    const pending = await crew.run(crew.agents.listCrewApprovals(crew.agent.primaryThreadId));

    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      delegationId: worker.id,
      childThreadId: worker.childThreadId,
      title: "Careful",
      approval: { id: "approval-1", title: "Run rm -rf build?" },
    });
    expect(await crew.run(crew.agents.listCrewApprovals(worker.childThreadId))).toEqual([]);

    await crew.run(crew.agents.cancelDelegationById(worker.id));
    expect(await crew.run(crew.agents.listCrewApprovals(crew.agent.primaryThreadId))).toEqual([]);
  });
});
