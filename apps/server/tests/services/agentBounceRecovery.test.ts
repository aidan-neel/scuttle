import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import * as NodePath from "node:path";
import { AgentDelegationId, AgentDelegationQuestionId, AgentId, TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { readAgentById } from "../../src/services/agent/agentStore.ts";
import {
  insertDelegation,
  insertThreadQuestion,
  listQuestionsByDelegationId,
  listUnnotifiedSettledDelegations,
  readDelegationById,
  readPendingThreadQuestionForDelegation,
} from "../../src/services/agent/agentWorkStore.ts";
import { buildCompactionSummary } from "../../src/services/compactionSummary.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import { createProjectAgent, runApp } from "../support/appRun.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { makeWaitUntil } from "../support/wait.ts";

const waitUntil = makeWaitUntil(4_000);

const abortableWait = (signal: AbortSignal): Promise<HarnessTurnResult> =>
  new Promise((resolve) => {
    if (signal.aborted) {
      resolve({ interrupted: true });
      return;
    }
    signal.addEventListener("abort", () => resolve({ interrupted: true }), { once: true });
  });

const makeBounceLayer = (askParentTimeoutMs = 5_000, dbPath = ":memory:") =>
  makeAppLayer({ dbPath }, undefined, { askParentTimeoutMs, enableCheckInScheduler: false });

const delegateLocal = (
  agents: AgentService.AgentService["Service"],
  agentId: AgentId,
  title: string,
) =>
  agents.delegateTask(agentId, {
    role: "workhorse",
    kind: "task",
    title,
    brief: title,
    runtime: "local",
  });

const delegateCompletedToRunning = (
  db: Parameters<typeof readDelegationById>[0],
  agents: AgentService.AgentService["Service"],
  agentId: AgentId,
  title: string,
) =>
  Effect.gen(function* () {
    const del = yield* delegateLocal(agents, agentId, title);
    yield* Effect.promise(() =>
      waitUntil(() => readDelegationById(db, agentId, del.id)?.status === "completed"),
    );
    db.prepare(
      "UPDATE agent_delegations SET status = 'running', completed_at = NULL WHERE id = ?",
    ).run(del.id);
    return del;
  });

const waitThreadIdle = (db: Parameters<typeof readThreadById>[0], threadId: string) =>
  Effect.promise(() => waitUntil(() => readThreadById(db, threadId)?.status.kind === "idle"));

const spyGatedTurns = (childGate: Promise<void>, parentStarted: () => void) =>
  spyOn(claudeAdapter, "runTurn").mockImplementation(
    async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
      if (input.prompt.includes("You are a delegated")) {
        await childGate;
        return { finalText: "Child finished." };
      }
      if (input.prompt.includes("Worker question from")) {
        parentStarted();
        return abortableWait(input.signal);
      }
      return { finalText: "Ok" };
    },
  );

const spyBlockingParentTurns = (parentStarted: () => void, failParent: () => boolean) =>
  spyOn(claudeAdapter, "runTurn").mockImplementation(
    async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
      if (input.prompt.includes("You are a delegated")) {
        await Bun.sleep(10);
        return { finalText: "Child turn finished" };
      }
      if (input.prompt.includes("Worker question from")) {
        if (failParent()) throw new Error("Parent model crashed");
        parentStarted();
        return abortableWait(input.signal);
      }
      return { finalText: "Ok" };
    },
  );

describe("Agent delegation bounce-back recovery and edge cases", () => {
  const temp = useTempDirs();
  afterEach(() => mock.restore());

  it("times out an unanswered question and restores the delegation to running", async () => {
    const { repo } = temp.gitRepo("scuttle-bounce-rec-");
    spyBlockingParentTurns(
      () => undefined,
      () => false,
    );

    await runApp(
      () =>
        Effect.gen(function* () {
          const { db } = yield* Sqlite.SqliteDatabase;
          const agents = yield* AgentService.AgentService;

          const { agent } = yield* createProjectAgent(repo, "edge-repo");

          const dTimeout = yield* delegateCompletedToRunning(
            db,
            agents,
            agent.id,
            "Timeout worker",
          );

          const timedOutQuestion = yield* agents.askParent(agent.id, dTimeout.id, {
            kind: "unexpected_error",
            question: "Will time out",
          });
          expect(timedOutQuestion.status).toBe("canceled");
          expect(timedOutQuestion.error).toContain("Timed out");
          expect(readDelegationById(db, agent.id, dTimeout.id)?.status).toBe("running");

          yield* waitThreadIdle(db, agent.primaryThreadId);
        }),
      makeBounceLayer(60),
    );
  });

  it("handles cancelDelegation while waiting, parent turn failure, and compaction", async () => {
    const { repo } = temp.gitRepo("scuttle-bounce-rec-");

    let failParent = false;
    const blockedParentStarted = Promise.withResolvers<void>();
    spyBlockingParentTurns(blockedParentStarted.resolve, () => failParent);

    await runApp(
      (_events, runtime) =>
        Effect.gen(function* () {
          const { db } = yield* Sqlite.SqliteDatabase;
          const agents = yield* AgentService.AgentService;
          const threads = yield* ThreadService.ThreadService;

          const { agent } = yield* createProjectAgent(repo, "edge-repo");

          const dCancel = yield* delegateCompletedToRunning(db, agents, agent.id, "Cancel worker");

          const askWaitPromise = runtime.runPromise(
            agents.askParent(agent.id, dCancel.id, { question: "Cancel while waiting" }),
          );
          yield* Effect.promise(() => blockedParentStarted.promise);

          expect(listUnnotifiedSettledDelegations(db, agent.id).map((d) => d.id)).not.toContain(
            dCancel.id,
          );
          const checkInWhileWaiting = yield* agents.runCheckIn(agent.id);
          expect(checkInWhileWaiting.activeDelegations).toBe(1);
          const primaryDetail = yield* threads.getDetail(agent.primaryThreadId);
          const summary = buildCompactionSummary({
            db,
            thread: primaryDetail.thread,
            turns: primaryDetail.turns,
          });
          expect(summary).toMatch(
            /\[waiting_parent\] \[EDGE-\d+\]\(scuttle-thread:\/\/[^)]+\) Cancel worker/,
          );

          const canceledDelegation = yield* agents.cancelDelegation(agent.id, dCancel.id);
          expect(canceledDelegation.status).toBe("canceled");
          const canceledQuestion = yield* Effect.promise(() => askWaitPromise);
          expect(canceledQuestion.status).toBe("canceled");
          expect(canceledQuestion.error).not.toContain("Timed out");

          yield* waitThreadIdle(db, agent.primaryThreadId);

          const dFail = yield* delegateCompletedToRunning(
            db,
            agents,
            agent.id,
            "Fail parent worker",
          );
          yield* agents.update(agent.id, { needsAttention: false });

          failParent = true;
          const failedQuestion = yield* agents.askParent(agent.id, dFail.id, {
            question: "Parent fails here",
          });
          expect(failedQuestion.status).toBe("failed");
          expect(failedQuestion.error).toContain("Parent model crashed");
          expect(readDelegationById(db, agent.id, dFail.id)?.status).toBe("running");
          expect(readAgentById(db, agent.id)?.needsAttention).toBe(true);
        }),
      makeBounceLayer(),
    );
  });

  it("cancels pending question and interrupts parent turn when child settles while waiting_parent", async () => {
    const { repo } = temp.gitRepo("scuttle-bounce-rec-");

    const childGate = Promise.withResolvers<void>();
    const parentStarted = Promise.withResolvers<void>();
    spyGatedTurns(childGate.promise, parentStarted.resolve);

    await runApp(
      (_events, runtime) =>
        Effect.gen(function* () {
          const { db } = yield* Sqlite.SqliteDatabase;
          const agents = yield* AgentService.AgentService;

          const { agent } = yield* createProjectAgent(repo, "child-settle-repo");

          const del = yield* delegateLocal(agents, agent.id, "Early exit worker");

          const askPromise = runtime.runPromise(
            agents.askParent(agent.id, del.id, { question: "Are you there?" }),
          );
          yield* Effect.promise(() => parentStarted.promise);
          expect(readDelegationById(db, agent.id, del.id)?.status).toBe("waiting_parent");

          childGate.resolve();

          const settledQ = yield* Effect.promise(() => askPromise);
          expect(settledQ.status).toBe("canceled");
          expect(settledQ.error).toContain("Child thread settled");
          yield* Effect.promise(() =>
            waitUntil(() => readDelegationById(db, agent.id, del.id)?.status === "completed"),
          );
          yield* waitThreadIdle(db, agent.primaryThreadId);
        }),
      makeBounceLayer(5_000),
    );
  });

  it("interrupts only the canceled worker parent turn and unblocks queued worker B immediately", async () => {
    const { repo } = temp.gitRepo("scuttle-bounce-rec-");

    const parentAStarted = Promise.withResolvers<void>();
    const childAGate = Promise.withResolvers<void>();
    let parentAAborted = false;
    let answerForB = "";

    const runtime = ManagedRuntime.make(makeBounceLayer(5_000));

    spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
        if (input.prompt.includes("You are a delegated") && input.prompt.includes("Worker A")) {
          await childAGate.promise;
          return { finalText: "Worker A done" };
        }
        if (input.prompt.includes("You are a delegated") && input.prompt.includes("Worker B")) {
          const apiUrl = input.extraEnv!.SCUTTLE_API_URL;
          expect(apiUrl).toBeDefined();
          await parentAStarted.promise;
          const res = await runtime.runPromise(
            Effect.gen(function* () {
              const agents = yield* AgentService.AgentService;
              return yield* agents.askParent(
                AgentId.make(input.extraEnv!.SCUTTLE_AGENT_ID!),
                AgentDelegationId.make(input.extraEnv!.SCUTTLE_DELEGATION_ID!),
                { question: "QUESTION_B" },
              );
            }),
          );
          answerForB = res.answer ?? "";
          return { finalText: `Worker B done: ${answerForB}` };
        }
        if (input.prompt.includes("Worker question from") && input.prompt.includes("QUESTION_A")) {
          parentAStarted.resolve();
          const res = await abortableWait(input.signal);
          parentAAborted = res.interrupted === true;
          return res;
        }
        if (input.prompt.includes("Worker question from") && input.prompt.includes("QUESTION_B")) {
          return { finalText: "Answer for B" };
        }
        return { finalText: "Ok" };
      },
    );

    try {
      await runtime.runPromise(
        Effect.gen(function* () {
          const { db } = yield* Sqlite.SqliteDatabase;
          const agents = yield* AgentService.AgentService;

          const { agent } = yield* createProjectAgent(repo, "concurrent-cancel");

          const [dA, dB] = yield* Effect.all([
            delegateLocal(agents, agent.id, "Worker A"),
            delegateLocal(agents, agent.id, "Worker B"),
          ]);

          const askAPromise = runtime.runPromise(
            agents.askParent(agent.id, dA.id, { question: "QUESTION_A" }),
          );
          yield* Effect.promise(() => parentAStarted.promise);
          yield* Effect.promise(() =>
            waitUntil(() => readPendingThreadQuestionForDelegation(db, dB.id) !== null),
          );

          const canceledA = yield* agents.cancelDelegation(agent.id, dA.id);
          expect(canceledA.status).toBe("canceled");
          const settledA = yield* Effect.promise(() => askAPromise);
          expect(settledA.status).toBe("canceled");

          yield* Effect.promise(() =>
            waitUntil(() => readDelegationById(db, agent.id, dB.id)?.status === "completed"),
          );
          expect(parentAAborted).toBe(true);
          expect(answerForB).toBe("Answer for B");
          childAGate.resolve();
        }),
      );
    } finally {
      await runtime.dispose();
    }
  });

  it("immediately unblocks awaiting /ask with canceled status when agent is deleted", async () => {
    const { repo } = temp.gitRepo("scuttle-bounce-rec-");

    const parentStarted = Promise.withResolvers<void>();
    const childGate = Promise.withResolvers<void>();
    spyGatedTurns(childGate.promise, parentStarted.resolve);

    await runApp(
      (_events, runtime) =>
        Effect.gen(function* () {
          const { db } = yield* Sqlite.SqliteDatabase;
          const agents = yield* AgentService.AgentService;

          const { agent } = yield* createProjectAgent(repo, "delete-agent-repo");

          const del = yield* delegateLocal(agents, agent.id, "Blocked worker");

          const askPromise = runtime.runPromise(
            agents.askParent(agent.id, del.id, { question: "Are you still there?" }),
          );
          yield* Effect.promise(() => parentStarted.promise);

          const startMs = Date.now();
          yield* agents.remove(agent.id);
          const settled = yield* Effect.promise(() => askPromise);
          expect(Date.now() - startMs).toBeLessThan(1_000);
          expect(settled.status).toBe("canceled");
          expect(settled.error).toContain("deleted");

          const remaining = db
            .query<{ readonly count: number }, [string]>(
              "SELECT COUNT(*) AS count FROM agent_delegation_questions WHERE agent_id = ?",
            )
            .get(agent.id);
          expect(remaining?.count).toBe(0);
          childGate.resolve();
        }),
      makeBounceLayer(30_000),
    );
  });

  it("queues a waiting_parent worker to resume and cancels its question across a real SQLite file restart", async () => {
    const { root, repo } = temp.gitRepo("scuttle-bounce-rec-");
    const dbPath = NodePath.join(root, "scuttle.sqlite");

    const delId = AgentDelegationId.make("del-file-crash");
    const qId = AgentDelegationQuestionId.make("q-file-crash");
    let agentId!: AgentId;

    await runApp(
      () =>
        Effect.gen(function* () {
          const { db } = yield* Sqlite.SqliteDatabase;
          const threads = yield* ThreadService.ThreadService;

          const { project: proj, agent } = yield* createProjectAgent(repo, "restart-repo");
          agentId = agent.id;

          const child = yield* threads.createIdle({
            projectId: proj.id,
            title: "Restarted child",
            runtime: "local",
            branch: "main",
            modelSelection: agent.modelSelection,
          });
          const now = new Date().toISOString();
          db.prepare(
            `INSERT INTO turns
             (id, thread_id, seq, origin, session_epoch, user_message, assistant_message, thinking_text, status, started_at, cost_usd, model_selection_json)
           VALUES (?, ?, 1, 'user', 0, 'work', '', '', 'running', ?, 0, ?)`,
          ).run(TurnId.make("turn-crash-1"), child.id, now, JSON.stringify(agent.modelSelection));
          insertDelegation(db, {
            id: delId,
            agentId: agent.id,
            parentThreadId: agent.primaryThreadId,
            childThreadId: child.id,
            role: "workhorse",
            kind: "task",
            title: "Restarted child",
            brief: "Work",
            modelSelection: agent.modelSelection,
            status: "waiting_parent",
            starting: false,
            bounceCount: 1,
            maxBounces: 3,
            createdAt: now,
          });
          insertThreadQuestion(db, {
            id: qId,
            delegationId: delId,
            agentId: agent.id,
            childThreadId: child.id,
            parentThreadId: agent.primaryThreadId,
            kind: "other",
            question: "Still waiting after restart?",
            status: "pending",
            bounceNumber: 1,
            createdAt: now,
          });
        }),
      makeBounceLayer(5_000, dbPath),
    );

    await runApp(
      () =>
        Effect.gen(function* () {
          const { db } = yield* Sqlite.SqliteDatabase;
          yield* AgentService.AgentService;
          expect(readDelegationById(db, agentId, delId)?.status).toBe("queued");
          const questions = listQuestionsByDelegationId(db, delId);
          expect(questions).toHaveLength(1);
          expect(questions[0]?.agentId).toBe(agentId);
          expect(questions[0]?.status).toBe("canceled");
        }),
      makeBounceLayer(5_000, dbPath),
    );
  });
});
