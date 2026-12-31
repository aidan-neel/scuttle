import { afterEach, describe, expect, it } from "bun:test";
import {
  type AgentDelegation,
  type AgentDelegationKind,
  type AgentModelRole,
  DEFAULT_RUN_CAPS,
  type RunCaps,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { readDelegationByDelegationId } from "../../../src/services/agent/agentWorkStore.ts";
import { listOwedWakeups } from "../../../src/services/agent/owedWakeupStore.ts";
import { updateGovernanceSettings } from "../../../src/services/governance/governanceStore.ts";
import { listQueuedTurnsByThread } from "../../../src/services/threadQueueStore.ts";
import { readThreadById } from "../../../src/services/threadStore.ts";
import { type ApprovalRow, rowToApproval } from "../../../src/services/turnQueries.ts";
import type { ServerLimits } from "../../../src/serverLimits.ts";
import { type CrewHarness, makeCrewHarness, until } from "../../support/crewHarness.ts";

let crew: CrewHarness;
afterEach(() => crew.dispose());

const start = async (caps: Partial<RunCaps>, limits: Partial<ServerLimits> = {}) => {
  crew = await makeCrewHarness(limits, { projectKind: "plain-folder" });
  updateGovernanceSettings(crew.db, { runCaps: { ...DEFAULT_RUN_CAPS, ...caps } });
};

const lead = () => crew.agent.primaryThreadId;
const statusOf = (worker: AgentDelegation) =>
  readDelegationByDelegationId(crew.db, worker.id)?.status;
const pauseCards = () =>
  crew.db
    .query<ApprovalRow, [string]>(
      "SELECT * FROM approvals WHERE thread_id = ? AND budget_json IS NOT NULL ORDER BY rowid",
    )
    .all(lead())
    .map(rowToApproval);

const delegate = async (
  title: string,
  kind: AgentDelegationKind = "task",
  role: AgentModelRole = "small",
) =>
  crew.run(
    Effect.result(
      crew.agents.delegateTask(crew.agent.id, {
        role,
        kind,
        title,
        brief: title,
        runtime: "local",
      }),
    ),
  );

const accepted = async (...args: Parameters<typeof delegate>) => {
  const result = await delegate(...args);
  if (result._tag === "Failure") throw new Error(result.failure.message);
  return result.success;
};

const refused = async (...args: Parameters<typeof delegate>) => {
  const result = await delegate(...args);
  if (result._tag === "Success") throw new Error("Expected the worker to be refused.");
  return result.failure.message;
};

const say = async (prompt: string) => {
  const before = (await crew.turns()).length;
  await crew.run(crew.agents.sendTurn(crew.agent.id, { prompt }));
  await until(async () => {
    const turns = await crew.turns();
    return turns.length > before && turns.every((turn) => turn.status !== "running");
  });
};

const answer = (option: "Continue" | "Stop") =>
  crew.run(
    crew.threads.respondApproval(lead(), pauseCards()[0]!.id, {
      answers: { continue: [option] },
    }),
  );

const runWorker = async (title: string, kind?: AgentDelegationKind, role?: AgentModelRole) => {
  const worker = await accepted(title, kind, role);
  crew.finish(title);
  await until(() => statusOf(worker) === "completed");
  return worker;
};

const spend = (title: string, outputTokens: number) => {
  const usage = { inputTokens: 0, outputTokens, cacheReadTokens: 0 };
  crew.emit(title, { kind: "session", providerSessionId: `session-${title}` });
  crew.emit(title, { kind: "usage", usage, turnTotals: usage });
};

describe("the turn cap", () => {
  it("parks the run once, with one card that says what it used", async () => {
    await start({ maxTurns: 2 });
    await say("Build it");
    const worker = await accepted("One");
    await crew.started("One");

    expect(await refused("Two")).toContain("This run is paused: it used 2 of 2 turns.");
    expect(await refused("Three")).toContain("End your turn now.");

    expect(pauseCards()).toMatchObject([
      {
        kind: "question",
        title: "Run paused",
        description: "This run used 2 of 2 turns. Continue?",
        status: "pending",
        budget: { kind: "budget_paused", cap: "turns", used: 2, limit: 2, usage: { turns: 2 } },
      },
    ]);
    expect(readThreadById(crew.db, lead())?.status.kind).toBe("needs-input");
    expect(crew.threads.runs.status(worker.childThreadId)).toMatchObject({
      kind: "budget_paused",
      cap: "turns",
    });
    expect(statusOf(worker)).toBe("running");
  });

  it("keeps the wakeup it refused, and the turn that continues the run carries its news", async () => {
    await start({ maxTurns: 2 });
    await say("Build it");
    const worker = await accepted("One");
    crew.finish("One");
    await until(() => statusOf(worker) === "completed" && pauseCards().length === 1);
    expect(await crew.wakeups()).toHaveLength(0);
    expect(listOwedWakeups(crew.db)).toEqual([lead()]);

    updateGovernanceSettings(crew.db, { runCaps: DEFAULT_RUN_CAPS });
    expect(await refused("Two")).toContain("This run is paused");
    await answer("Continue");

    await until(() => listOwedWakeups(crew.db).length === 0);
    expect(crew.prompts.at(-1)).toContain("One report");
    expect(crew.threads.runs.status(lead()).kind).toBe("within");
  });

  it("holds a worker's queued message until the user continues", async () => {
    await start({ maxTurns: 2 });
    await say("Build it");
    const worker = await accepted("One");
    await crew.started("One");
    await refused("Two");
    await crew.run(crew.agents.messageDelegation(worker.id, "Also this."));
    crew.finish("One");
    await until(() => readThreadById(crew.db, worker.childThreadId)?.status.kind !== "running");
    await Bun.sleep(50);

    expect(await crew.turns(worker.childThreadId)).toHaveLength(1);
    expect(listQueuedTurnsByThread(crew.db, worker.childThreadId)).toHaveLength(1);
    expect(readThreadById(crew.db, worker.childThreadId)?.status.kind).not.toBe("error");

    updateGovernanceSettings(crew.db, { runCaps: DEFAULT_RUN_CAPS });
    await answer("Continue");
    await until(async () => (await crew.turns(worker.childThreadId)).length === 2);
  });
});

describe("the user's answer", () => {
  it("opens a fresh budget on Continue", async () => {
    await start({ maxTurns: 2 });
    await say("Build it");
    await runWorker("One");
    await until(() => pauseCards().length === 1);

    await answer("Continue");
    await until(async () => (await crew.turns()).at(-1)?.userMessage.includes("Continue") === true);

    expect(crew.threads.runs.status(lead())).toMatchObject({ kind: "within" });
    expect(pauseCards()).toMatchObject([{ status: "resolved" }]);
  });

  it("leaves the run paused on Stop until the user writes again", async () => {
    await start({ maxTurns: 2 });
    await say("Build it");
    await accepted("One");
    await refused("Two");
    const turns = (await crew.turns()).length;

    await answer("Stop");
    await Bun.sleep(50);
    expect(await crew.turns()).toHaveLength(turns);
    expect(await refused("Two")).toContain("This run is paused");
    expect(pauseCards()).toHaveLength(1);

    await say("Carry on");
    expect((await accepted("Two")).status).toBe("running");
  });

  it("is not needed for the user's own messages, which always go through", async () => {
    await start({ maxTurns: 1 });
    await say("First");
    await say("Second");
    await say("Third");
    expect(await crew.turns()).toHaveLength(3);
    expect(pauseCards()).toHaveLength(0);
  });
});

describe("the spend cap", () => {
  it("stops every running turn in the run as soon as it is reached", async () => {
    await start({ maxSpendUsd: 1 });
    await say("Build it");
    const spender = await accepted("Spender");
    const bystander = await accepted("Bystander");
    await crew.started("Spender");
    await crew.started("Bystander");

    spend("Spender", 1_000);
    await Bun.sleep(300);
    expect(statusOf(spender)).toBe("running");

    spend("Spender", 5_000_000);
    await until(() => [spender, bystander].every((worker) => statusOf(worker) === "canceled"));

    const [turn] = await crew.turns(bystander.childThreadId);
    expect(turn?.status).toBe("interrupted");
    expect(readDelegationByDelegationId(crew.db, bystander.id)?.resultSummary).toContain(
      "This run is paused",
    );
    expect(pauseCards()).toMatchObject([
      { budget: { cap: "spend", limit: 1, used: expect.any(Number) } },
    ]);
    expect(await refused("More")).toContain("This run is paused");
  });
});

describe("the review round cap", () => {
  it("allows the set number of rounds, then asks", async () => {
    await start({ maxReviewRounds: 2 });
    await say("Build it");
    await runWorker("Review 1", "review", "review");
    await runWorker("Fix 1");
    await runWorker("Review 2", "task", "review");

    expect((await accepted("Fix 2")).status).toBe("running");
    expect(await refused("Review 3", "review", "review")).toContain("2 of 2 review rounds");
    expect(pauseCards()).toMatchObject([{ budget: { cap: "review_rounds", used: 2, limit: 2 } }]);
  });
});

describe("the cap on workers at once", () => {
  it("queues the extra worker and starts it when one settles", async () => {
    await start({ maxConcurrentWorkers: 2 }, { maxActiveWorkers: 8 });
    await say("Build it");
    await accepted("One");
    await accepted("Two");
    const third = await accepted("Three");
    expect(statusOf(third)).toBe("queued");
    expect(crew.threads.runs.status(lead())).toMatchObject({
      kind: "within",
      usage: { activeWorkers: 2 },
    });

    crew.finish("One");
    await until(() => statusOf(third) === "running");
  });

  it("does not hold up another run", async () => {
    await start({ maxConcurrentWorkers: 1 }, { maxActiveWorkers: 8 });
    const { thread: other } = await crew.run(
      crew.threads.create({
        projectId: crew.project.id,
        title: "Other",
        prompt: "Look around",
        runtime: "local",
        branch: "main",
        modelSelection: crew.agent.modelSelection,
      }),
    );
    await accepted("One");
    expect(statusOf(await accepted("Two"))).toBe("queued");

    const elsewhere = await crew.run(
      crew.agents.delegateFromThread(other.id, {
        role: "small",
        kind: "task",
        title: "Elsewhere",
        brief: "Elsewhere",
        runtime: "local",
      }),
    );
    expect(statusOf(elsewhere)).toBe("running");
  });
});

describe("a worker whose lead is on another machine", () => {
  it("is a run of its own, and is refused without a card the user cannot see", async () => {
    await start({ maxTurns: 1 });
    const worker = await accepted("Remote");
    await crew.started("Remote");
    crew.db
      .query(
        "INSERT INTO inbound_parents (thread_id, origin_environment_id, origin_thread_id, project_id, caller_provider_kind, origin_depth, last_seen_at) VALUES (?, 'laptop', 'far', ?, 'claude', 0, ?)",
      )
      .run(lead(), crew.project.id, new Date().toISOString());

    const nested = await crew.run(
      Effect.result(
        crew.agents.delegateFromThread(worker.childThreadId, {
          role: "small",
          kind: "task",
          title: "Nested",
          brief: "Nested",
          runtime: "local",
        }),
      ),
    );

    if (nested._tag === "Success") throw new Error("Expected the worker to be refused.");
    expect(nested.failure.message).toContain("Tell your lead where you stopped");
    expect(crew.db.query("SELECT 1 FROM approvals").all()).toEqual([]);
    expect(crew.threads.runs.status(worker.childThreadId)).toMatchObject({
      kind: "budget_paused",
      cap: "turns",
      limit: 1,
    });
  });
});
