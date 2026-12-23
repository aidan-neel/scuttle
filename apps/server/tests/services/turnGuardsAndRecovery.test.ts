import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as ProviderService from "../../src/services/ProviderService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { readAgentById } from "../../src/services/agent/agentStore.ts";
import { listDelegations } from "../../src/services/agent/agentWorkStore.ts";
import { readThreadById, readThreadContextHash } from "../../src/services/threadStore.ts";
import {
  awaitDelegation,
  awaitTurn,
  createProjectAgent,
  GPT_5_CODEX,
  runApp,
  SONNET_4_5,
  startThread,
} from "../support/appRun.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import {
  insertRunningTurn,
  makeDb,
  MODEL,
  runFakeClaudeTurn,
  threadId,
  turnId,
} from "../support/turnCostHarness.ts";

const quietWakeups = () =>
  makeAppLayer({ dbPath: ":memory:" }, undefined, { wakeupDebounceMs: 60_000 });

describe("turn guards and deferred commit", () => {
  const temp = useTempDirs();
  afterEach(() => mock.restore());

  it("keeps the staged model when the selection changes before the adapter starts", async () => {
    const dir = temp.make("scuttle-staged-model-");
    const db = makeDb(null, dir);
    const adapter = spyOn(claudeAdapter, "runTurn").mockResolvedValue({ finalText: "Done" });
    try {
      insertRunningTurn(db, {});
      await runFakeClaudeTurn({
        db,
        dir,
        turnId,
        lines: [],
        onRun: () => {
          db.query("UPDATE threads SET model = ? WHERE id = ?").run(SONNET_4_5.model, threadId);
        },
      });
      expect(adapter.mock.calls[0]?.[0].model).toBe(MODEL);
      expect(readThreadById(db, threadId)?.modelSelection.model).toBe(SONNET_4_5.model);
    } finally {
      db.close();
    }
  });

  it("defers mid-run model updates without rollover and guards stale epoch writes in turnRunner", async () => {
    const { repo } = temp.gitRepo("scuttle-guard-test-");

    const turn0Gate = Promise.withResolvers<void>();
    const turn0Started = Promise.withResolvers<void>();

    spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
        turn0Started.resolve();
        await turn0Gate.promise;
        input.emit({ kind: "session", providerSessionId: "late-epoch0-sess" });
        input.emit({ kind: "usage", usage: { inputTokens: 999, outputTokens: 111 } });
        return {
          finalText: "Finished epoch 0",
          providerSessionId: "late-epoch0-sess",
          usage: { inputTokens: 999, outputTokens: 111 },
        };
      },
    );

    await runApp(
      (events) =>
        Effect.gen(function* () {
          const { db } = yield* Sqlite.SqliteDatabase;
          const providers = yield* ProviderService.ProviderService;
          const threads = yield* ThreadService.ThreadService;

          const created = yield* startThread(repo, "guards-repo", "Initial running turn");

          yield* Effect.promise(() => turn0Started.promise);

          const midRunUpdate = yield* threads.update(created.thread.id, {
            modelSelection: GPT_5_CODEX,
          });
          expect(midRunUpdate.modelSelection.model).toBe("gpt-5-codex");
          expect(midRunUpdate.sessionEpoch ?? 0).toBe(0);
          yield* threads.update(created.thread.id, {
            modelSelection: SONNET_4_5,
          });

          const stillRunning = readThreadById(db, created.thread.id)!;
          expect(stillRunning.sessionEpoch ?? 0).toBe(0);
          expect(stillRunning.modelSelection.model).toBe("claude-sonnet-4-5");
          expect(stillRunning.activeSummary).toBeUndefined();

          db.prepare(
            "UPDATE threads SET session_epoch = 1, provider_session_id = NULL, last_usage_json = NULL WHERE id = ?",
          ).run(created.thread.id);
          turn0Gate.resolve();

          yield* awaitTurn(events, { id: created.turns[0]!.id });

          const afterLateFinish = readThreadById(db, created.thread.id)!;
          expect(afterLateFinish.sessionEpoch).toBe(1);
          expect(afterLateFinish.providerSessionId).toBeUndefined();
          expect(afterLateFinish.lastUsage).toBeUndefined();

          yield* providers.updateConfig(ProviderId.make("codex"), { enabled: false });
          const disabledErr = yield* threads
            .sendTurn(created.thread.id, {
              prompt: "Should reject before rollover",
              modelSelection: GPT_5_CODEX,
            })
            .pipe(Effect.flip);
          expect(disabledErr.message).toContain("disabled");

          const afterDisabled = readThreadById(db, created.thread.id)!;
          expect(afterDisabled.sessionEpoch).toBe(1);
          expect(afterDisabled.modelSelection.providerId).toBe(ProviderId.make("claude"));
        }),
      quietWakeups(),
    );
  });

  it("applies AgentService.update model and runtime changes while the primary thread is running without interrupting the turn", async () => {
    const { repo } = temp.gitRepo("scuttle-guard-test-");

    const turnGate = Promise.withResolvers<void>();
    const turnStarted = Promise.withResolvers<void>();

    spyOn(claudeAdapter, "runTurn").mockImplementation(async (): Promise<HarnessTurnResult> => {
      turnStarted.resolve();
      await turnGate.promise;
      return {
        finalText: "Agent turn completed",
        providerSessionId: "agent-running-sess",
      };
    });

    await runApp(
      (events) =>
        Effect.gen(function* () {
          const { db } = yield* Sqlite.SqliteDatabase;
          const agents = yield* AgentService.AgentService;

          const { agent: seeded } = yield* createProjectAgent(repo, "agent-guards-repo");
          yield* agents.update(seeded.id, { modelSelection: SONNET_4_5 });

          const runningTurn = yield* agents.sendTurn(seeded.id, {
            prompt: "Active agent turn",
          });
          yield* Effect.promise(() => turnStarted.promise);

          const updated = yield* agents.update(seeded.id, {
            modelSelection: GPT_5_CODEX,
            runtime: "worktree",
          });
          expect(updated.modelSelection).toEqual(GPT_5_CODEX);
          expect(updated.runtime).toBe("worktree");

          const agentRow = readAgentById(db, seeded.id)!;
          const threadRow = readThreadById(db, seeded.primaryThreadId)!;
          expect(agentRow.modelSelection).toEqual(GPT_5_CODEX);
          expect(threadRow.modelSelection.providerId).toBe(ProviderId.make("codex"));
          expect(threadRow.modelSelection.model).toBe("gpt-5-codex");
          expect(threadRow.sessionEpoch ?? 0).toBe(0);
          expect(threadRow.status.kind).toBe("running");
          expect(threadRow.runtime).toBe("worktree");
          expect(threadRow.cwd).toBe(repo);
          expect(threadRow.worktreePath).toBeUndefined();

          turnGate.resolve();
          yield* awaitTurn(events, { id: runningTurn.id });
        }),
      quietWakeups(),
    );
  });

  it("defers context hash and delegation notification until completion, retries post-compact handoff, and caps unnotified delegations at 10", async () => {
    const { repo } = temp.gitRepo("scuttle-guard-test-");

    let failPrimary = true;
    const prompts: string[] = [];
    spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
        if (input.prompt.includes("You are a delegated")) {
          return { finalText: "Child done", providerSessionId: "child-sess" };
        }
        prompts.push(input.prompt);
        if (failPrimary) {
          input.emit({ kind: "session", providerSessionId: "partial-sess-id" });
          throw new Error("Simulated launch failure");
        }
        input.emit({ kind: "session", providerSessionId: "good-sess-id" });
        return { finalText: "Recovered cleanly", providerSessionId: "good-sess-id" };
      },
    );

    await runApp(
      (events) =>
        Effect.gen(function* () {
          const { db } = yield* Sqlite.SqliteDatabase;
          const agents = yield* AgentService.AgentService;
          const threads = yield* ThreadService.ThreadService;

          const { agent } = yield* createProjectAgent(repo, "retry-repo");

          for (let i = 0; i < 12; i += 1) {
            const del = yield* agents.delegateTask(agent.id, {
              role: "fast",
              kind: "task",
              title: `BatchTask-${i}`,
              brief: `Run batch ${i}`,
              runtime: "local",
            });
            yield* awaitDelegation(events, del.id);
          }

          const failedTurn = yield* agents.sendTurn(agent.id, { prompt: "First attempt fails" });
          yield* awaitTurn(events, { id: failedTurn.id }, "failed");

          expect(readThreadContextHash(db, agent.primaryThreadId)).toBeNull();
          expect(
            listDelegations(db, agent.id, 20).every((d) => d.parentNotifiedAt === undefined),
          ).toBe(true);

          failPrimary = false;
          const retryTurn = yield* agents.sendTurn(agent.id, { prompt: "Retry succeeds" });
          yield* awaitTurn(events, { id: retryTurn.id });

          const retryPrompt = prompts[1]!;
          expect(retryPrompt).toContain("<scuttle_agent_context>");
          expect(retryPrompt).toContain("BatchTask-0");
          expect(retryPrompt).toContain("BatchTask-9");
          expect(retryPrompt).not.toContain("BatchTask-10 (delegation");
          expect(readThreadContextHash(db, agent.primaryThreadId)).not.toBeNull();

          const notifiedAfterFirst = listDelegations(db, agent.id, 20).filter(
            (d) => d.parentNotifiedAt !== undefined,
          );
          expect(notifiedAfterFirst).toHaveLength(10);

          const overflowTurn = yield* agents.sendTurn(agent.id, { prompt: "Drain remaining 2" });
          yield* awaitTurn(events, { id: overflowTurn.id });
          expect(prompts[2]!).toContain("BatchTask-10");
          expect(prompts[2]!).toContain("BatchTask-11");

          yield* threads.compact(agent.primaryThreadId, { focus: "Preserve after crash" });
          failPrimary = true;
          const postCompactFail = yield* agents.sendTurn(agent.id, {
            prompt: "Post-compact first attempt crashes",
          });
          yield* awaitTurn(events, { id: postCompactFail.id }, "failed");

          expect(readThreadById(db, agent.primaryThreadId)?.providerSessionId).toBe(
            "partial-sess-id",
          );

          failPrimary = false;
          const postCompactRetry = yield* agents.sendTurn(agent.id, {
            prompt: "Post-compact retry",
          });
          yield* awaitTurn(events, { id: postCompactRetry.id });
          const postCompactRetryPrompt = prompts[prompts.length - 1]!;
          expect(postCompactRetryPrompt).toContain("<scuttle_agent_context>");
          expect(postCompactRetryPrompt).toContain("<scuttle_session_handoff>");
          expect(postCompactRetryPrompt).toContain("Preserve after crash");
        }),
      quietWakeups(),
    );
  }, 30_000);

  it("re-syncs a diverged primary thread model when AgentService.update receives the agent's stored modelSelection", async () => {
    const { repo } = temp.gitRepo("scuttle-guard-test-");

    await runApp(
      () =>
        Effect.gen(function* () {
          const { db } = yield* Sqlite.SqliteDatabase;
          const agents = yield* AgentService.AgentService;
          const threads = yield* ThreadService.ThreadService;

          const { agent: seeded } = yield* createProjectAgent(repo, "resync-repo");
          yield* agents.update(seeded.id, { modelSelection: SONNET_4_5 });
          yield* threads.update(seeded.primaryThreadId, { modelSelection: GPT_5_CODEX });

          const agentBefore = readAgentById(db, seeded.id)!;
          const threadBefore = readThreadById(db, seeded.primaryThreadId)!;
          expect(agentBefore.modelSelection).toEqual(SONNET_4_5);
          expect(threadBefore.modelSelection.providerId).toBe(ProviderId.make("codex"));
          expect(threadBefore.modelSelection.model).toBe("gpt-5-codex");

          yield* agents.update(seeded.id, { modelSelection: agentBefore.modelSelection });

          const agentAfter = readAgentById(db, seeded.id)!;
          const threadAfter = readThreadById(db, seeded.primaryThreadId)!;
          expect(agentAfter.modelSelection).toEqual(SONNET_4_5);
          expect(threadAfter.modelSelection.providerId).toBe(ProviderId.make("claude"));
          expect(threadAfter.modelSelection.providerKind).toBe("claude");
          expect(threadAfter.modelSelection.model).toBe("claude-sonnet-4-5");
        }),
      quietWakeups(),
    );
  });
});
