import { describe, expect, it, spyOn } from "bun:test";
import type { Agent, ServerPushEvent } from "@scuttle/contracts";
import {
  AgentCheckInId,
  AgentDelegationId,
  AgentId,
  ProjectId,
  ProviderId,
  ThreadId,
} from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { makeAppLayer } from "../../src/server.ts";
import { passingProbe } from "../support/completionProbes.ts";
import * as ServerConfig from "../../src/config.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import { wrapPromptForThread } from "../../src/services/agent/agentContext.ts";
import { isCheckInDue, runDueCheckIns } from "../../src/services/agent/agentCheckInScheduler.ts";
import { listMemories } from "../../src/services/agent/agentStore.ts";
import { insertDelegation } from "../../src/services/agent/agentWorkStore.ts";
import {
  insertThreadRow,
  readThreadById,
  updateThreadContextHash,
} from "../../src/services/threadStore.ts";
import { setup as setupAgentContext } from "../contextScan/agentFixture.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { makeWaitUntil } from "../support/wait.ts";
import { awaitDelegation, createProjectAgent } from "../support/appRun.ts";

const occurrences = (text: string, needle: string): number => text.split(needle).length - 1;

const waitUntil = makeWaitUntil(2_000);

describe("agentContext & check-in scheduler", () => {
  const temp = useTempDirs();

  it("injects stable context once, sends delta-only or unwrapped prompts on resume, re-injects on hash change, and notifies settled delegations once", async () => {
    const { repo } = temp.gitRepo("scuttle-ctx-test-");

    const recordedPrompts: { threadId?: string; prompt: string }[] = [];
    let sessionSeq = 0;
    const runSpy = spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
        recordedPrompts.push({
          ...(input.providerSessionId ? { threadId: input.providerSessionId } : {}),
          prompt: input.prompt,
        });
        if (input.prompt.includes("You are a delegated")) {
          return {
            finalText: "Finished https://github.com/acme/repo/pull/99",
            providerSessionId: "child-sess-1",
          };
        }
        if (!input.providerSessionId) {
          sessionSeq += 1;
          const sid = `sess-${sessionSeq}`;
          input.emit({ kind: "session", providerSessionId: sid });
          return { finalText: "Acknowledged.", providerSessionId: sid };
        }
        return {
          finalText: "Done.",
          ...(input.providerSessionId ? { providerSessionId: input.providerSessionId } : {}),
        };
      },
    );

    const runtime = ManagedRuntime.make(
      makeAppLayer({ dbPath: ":memory:" }, undefined, {
        wakeupDebounceMs: 60_000,
        completionProbe: passingProbe,
      }),
    );
    const events: ServerPushEvent[] = [];

    try {
      await runtime.runPromise(
        Effect.gen(function* () {
          const eventBus = yield* EventBus.EventBus;
          const unsub = eventBus.subscribe((e) => events.push(e));
          const config = yield* ServerConfig.ServerConfig;
          const { db } = yield* Sqlite.SqliteDatabase;
          const agents = yield* AgentService.AgentService;

          const { agent } = yield* createProjectAgent(repo, "repo");
          const pinnedMemory = yield* agents.createMemory(agent.id, {
            category: "fact",
            title: "Pinned cache invariant",
            content: "Keep prefix cache stable",
            pinned: true,
            source: "user",
          });

          yield* agents.sendTurn(agent.id, { prompt: "First turn" });
          yield* Effect.promise(() =>
            waitUntil(() =>
              events.some(
                (e) =>
                  e.kind === "turn.upserted" &&
                  e.turn.threadId === agent.primaryThreadId &&
                  e.turn.userMessage === "First turn" &&
                  e.turn.status === "completed",
              ),
            ),
          );

          expect((yield* agents.list()).find((a) => a.id === agent.id)?.lastSummary).toBe(
            "Acknowledged.",
          );
          expect(recordedPrompts[0]!.prompt).toContain("<scuttle_agent_context>");
          expect(recordedPrompts[0]!.prompt).toContain("First turn");
          expect(recordedPrompts[0]!.prompt).toContain("/memories?q=");
          expect(recordedPrompts[0]!.prompt).not.toContain("Purpose:");
          expect(recordedPrompts[0]!.prompt).toContain("Share outcomes, not activity.");
          expect(recordedPrompts[0]!.prompt).not.toContain("status line during a long tool call");
          expect(recordedPrompts[0]!.prompt).toContain("You coordinate; workers do the work.");
          expect(recordedPrompts[0]!.prompt).not.toContain("scuttle_task_wait");
          expect(recordedPrompts[0]!.prompt).toContain(
            "returned directly to the waiting worker so it can proceed.",
          );
          expect(
            listMemories(db, agent.id, 10).find((m) => m.id === pinnedMemory.id)?.hitCount,
          ).toBe(1);

          yield* agents.sendTurn(agent.id, { prompt: "Second turn unwrapped" });
          yield* Effect.promise(() =>
            waitUntil(() =>
              events.some(
                (e) =>
                  e.kind === "turn.upserted" &&
                  e.turn.threadId === agent.primaryThreadId &&
                  e.turn.userMessage === "Second turn unwrapped" &&
                  e.turn.status === "completed",
              ),
            ),
          );
          for (const turn of recordedPrompts.slice(0, 2))
            expect(turn.prompt).toContain(
              "Workers: 0 running, 0 queued, limit off. Host: CPU normal, memory normal.",
            );
          expect(recordedPrompts[1]!.prompt).toContain("Second turn unwrapped");
          expect(recordedPrompts[1]!.prompt).not.toContain("<scuttle_agent_context>");
          expect(
            listMemories(db, agent.id, 10).find((m) => m.id === pinnedMemory.id)?.hitCount,
          ).toBe(1);

          yield* agents.update(agent.id, { purpose: "Own context management" });
          yield* agents.sendTurn(agent.id, { prompt: "Third turn after profile change" });
          yield* Effect.promise(() =>
            waitUntil(() =>
              events.some(
                (e) =>
                  e.kind === "turn.upserted" &&
                  e.turn.threadId === agent.primaryThreadId &&
                  e.turn.userMessage === "Third turn after profile change" &&
                  e.turn.status === "completed",
              ),
            ),
          );
          expect(recordedPrompts[2]!.prompt).not.toContain("<scuttle_agent_context>");
          expect(recordedPrompts[2]!.prompt).not.toContain("Keep prefix cache stable");
          expect(recordedPrompts[2]!.prompt).toContain("Purpose: Own context management");
          expect(
            listMemories(db, agent.id, 10).find((m) => m.id === pinnedMemory.id)?.hitCount,
          ).toBe(1);

          const del = yield* agents.delegateTask(agent.id, {
            role: "fast",
            kind: "task",
            title: "Audit cache",
            brief: "Check prompt caching",
            runtime: "local",
          });
          yield* awaitDelegation(events, del.id);

          const deltaOnlyWrapped = wrapPromptForThread({
            db,
            thread: readThreadById(db, agent.primaryThreadId)!,
            userPrompt: "Inspect resumed delta turn",
            apiBaseUrl: config.apiBaseUrlRef.url,
          });
          expect(deltaOnlyWrapped.prompt).not.toContain("<scuttle_agent_context>");
          expect(deltaOnlyWrapped.prompt).toContain("<scuttle_agent_delta");
          expect(deltaOnlyWrapped.pendingEffects.memoryIds).toEqual([]);

          yield* agents.sendTurn(agent.id, { prompt: "Fourth turn after delegation" });
          yield* Effect.promise(() =>
            waitUntil(() =>
              events.some(
                (e) =>
                  e.kind === "turn.upserted" &&
                  e.turn.threadId === agent.primaryThreadId &&
                  e.turn.userMessage === "Fourth turn after delegation" &&
                  e.turn.status === "completed",
              ),
            ),
          );
          const fourthPrompt = recordedPrompts.find((r) =>
            r.prompt.includes("Fourth turn after delegation"),
          )!.prompt;
          expect(fourthPrompt).not.toContain("<scuttle_agent_context>");
          expect(fourthPrompt).toContain("<scuttle_agent_delta");
          expect(fourthPrompt).toContain("Audit cache");
          expect(del.key).toMatch(/^[A-Z0-9]{2,4}-\d+$/);
          expect(fourthPrompt).toContain(
            `[${del.key}](scuttle-thread://${del.childThreadId}) Audit cache`,
          );
          expect(fourthPrompt).toContain("[#99](https://github.com/acme/repo/pull/99)");
          expect(
            listMemories(db, agent.id, 10).find((m) => m.id === pinnedMemory.id)?.hitCount,
          ).toBe(1);

          yield* agents.updateIssue(agent.id, del.issueId!, { state: "done", actor: "agent" });
          yield* agents.sendTurn(agent.id, { prompt: "Fifth turn clean" });
          yield* Effect.promise(() =>
            waitUntil(() =>
              events.some(
                (e) =>
                  e.kind === "turn.upserted" &&
                  e.turn.threadId === agent.primaryThreadId &&
                  e.turn.userMessage === "Fifth turn clean" &&
                  e.turn.status === "completed",
              ),
            ),
          );
          const fifthPrompt = recordedPrompts.find((r) =>
            r.prompt.includes("Fifth turn clean"),
          )!.prompt;
          expect(fifthPrompt).toContain("Fifth turn clean");
          expect(fifthPrompt).not.toContain("Newly settled delegations:");
          expect(
            listMemories(db, agent.id, 10).find((m) => m.id === pinnedMemory.id)?.hitCount,
          ).toBe(1);

          unsub();
        }),
      );
    } finally {
      runSpy.mockRestore();
      await runtime.dispose();
    }
  });

  it.each(["claude", "antigravity"] as const)(
    "keeps a worker's brief for a fresh %s session without repeating it on the first dispatch or a resumed turn",
    (kind) => {
      const env = setupAgentContext(kind, { plain: true });
      const parent = ThreadId.make("parent");
      insertThreadRow(env.db, {
        ...env.thread,
        id: parent,
        title: "Parent",
        now: env.thread.createdAt,
      });
      const brief = "Keep the original worker brief when the session is replaced.";
      insertDelegation(env.db, {
        id: AgentDelegationId.make("assignment"),
        parentThreadId: parent,
        childThreadId: env.thread.id,
        role: "medium",
        kind: "pr",
        title: "Fix session recovery",
        brief,
        modelSelection: env.thread.modelSelection,
        status: "running",
        starting: false,
        bounceCount: 0,
        maxBounces: 2,
        createdAt: env.thread.createdAt,
      });

      const first = wrapPromptForThread({
        db: env.db,
        thread: env.thread,
        userPrompt: `Delegation brief:\n${brief}`,
        apiBaseUrl: "http://127.0.0.1:4310",
        providerKind: kind,
      });
      updateThreadContextHash(env.db, env.thread.id, first.pendingEffects.contextHash!, 0);
      expect(first.freshSessionPrompt).toBeUndefined();
      expect(occurrences(first.prompt, brief)).toBe(1);

      const resumed = wrapPromptForThread({
        db: env.db,
        thread: { ...env.thread, providerSessionId: "session-1" },
        userPrompt: "Continue where you left off.",
        apiBaseUrl: "http://127.0.0.1:4310",
        providerKind: kind,
      });
      expect(resumed.prompt).toBe("Continue where you left off.");
      expect(occurrences(resumed.prompt, brief)).toBe(0);
      expect(occurrences(resumed.freshSessionPrompt ?? "", brief)).toBe(1);
      expect(resumed.freshSessionPrompt).toContain("<scuttle_worker_brief");
      expect(resumed.freshSessionPrompt).toContain("Task (pr): Fix session recovery");
      updateThreadContextHash(env.db, env.thread.id, "pending", 0);
      const retry = wrapPromptForThread({
        db: env.db,
        thread: { ...env.thread, providerSessionId: "replacement" },
        userPrompt: "Try again",
        apiBaseUrl: "http://scuttle.test",
        providerKind: kind,
      });
      expect(occurrences(retry.prompt, brief)).toBe(1);
      env.db.close();
    },
  );

  it("evaluates check-in intervals accurately and only runs due agents", async () => {
    const baseAgent: Agent = {
      id: AgentId.make("agent-1"),
      kind: "lead",
      projectId: ProjectId.make("proj-1"),
      projectName: "repo",
      projectPath: "/tmp/repo",
      name: "Repo",
      purpose: "",
      primaryThreadId: ThreadId.make("thread-1"),
      runtime: "local",
      modelSelection: {
        providerId: ProviderId.make("claude"),
        providerKind: "claude",
        model: "claude-opus-5-5",
      },
      modelStack: {},
      instructionsMd: "",
      pinned: false,
      needsAttention: false,
      createdAt: "2026-11-25T00:00:00Z",
      updatedAt: "2026-11-25T00:00:00Z",
    };

    const nowMs = Date.parse("2026-11-25T01:00:00Z");
    expect(isCheckInDue(baseAgent, nowMs)).toBe(false);
    expect(isCheckInDue({ ...baseAgent, checkInIntervalMinutes: 0 }, nowMs)).toBe(false);
    expect(isCheckInDue({ ...baseAgent, checkInIntervalMinutes: 30 }, nowMs)).toBe(true);
    expect(
      isCheckInDue(
        { ...baseAgent, checkInIntervalMinutes: 30, lastCheckInAt: "2026-11-25T00:45:00Z" },
        nowMs,
      ),
    ).toBe(false);
    expect(
      isCheckInDue(
        { ...baseAgent, checkInIntervalMinutes: 30, lastCheckInAt: "2026-11-25T00:30:00Z" },
        nowMs,
      ),
    ).toBe(true);

    const ranFor: string[] = [];
    const dueAgent = { ...baseAgent, id: AgentId.make("due-1"), checkInIntervalMinutes: 15 };
    const freshAgent = {
      ...baseAgent,
      id: AgentId.make("fresh-1"),
      checkInIntervalMinutes: 15,
      lastCheckInAt: "2026-11-25T00:55:00Z",
    };

    const count = await Effect.runPromise(
      runDueCheckIns({
        listAgents: () => [baseAgent, dueAgent, freshAgent],
        now: () => nowMs,
        runCheckIn: (agentId) => {
          ranFor.push(agentId);
          return Effect.succeed({
            id: AgentCheckInId.make("chk-1"),
            agentId,
            summary: "ok",
            activeDelegations: 0,
            openPrs: 0,
            openIssues: 0,
            createdAt: new Date(nowMs).toISOString(),
          });
        },
      }),
    );

    expect(count).toBe(1);
    expect(ranFor).toEqual(["due-1"]);
  });
});
