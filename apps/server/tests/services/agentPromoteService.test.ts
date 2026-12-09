import { describe, expect, it, spyOn } from "bun:test";
import { PromoteThreadToAgentResult, type ServerPushEvent } from "@scuttle/contracts";
import { AgentDelegationId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { sessionToolNames } from "../../src/mcp/sessionTools.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import { wrapPromptForThread } from "../../src/services/agent/agentContext.ts";
import {
  insertDelegation,
  readDelegationByDelegationId,
} from "../../src/services/agent/agentWorkStore.ts";
import type { PromotionModel } from "../../src/services/agent/agentPromoteOps.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import { SONNET_4_5, apiRequest, awaitTurn, runApp, startThread } from "../support/appRun.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { waitUntil } from "../support/wait.ts";

const MODEL_REPLY = JSON.stringify({
  name: "Parser Lead",
  purpose: "Owns the streaming parser rewrite.",
  instructionsAppend: "Run `bun test` before pushing.",
  memories: [
    {
      category: "decision",
      title: "Stream tokens",
      content: "Chosen to bound memory.",
      pinned: true,
    },
    {
      category: "convention",
      title: "Tests first",
      content: "Write the failing test first.",
      pinned: false,
    },
  ],
  scratchpad: "Next: handle trailing commas.",
});

const layerWith = (promotionModel: PromotionModel) =>
  makeAppLayer({ dbPath: ":memory:" }, undefined, { wakeupDebounceMs: 60_000, promotionModel });

const mockClaude = (prompts: HarnessTurnInput[] = []) =>
  spyOn(claudeAdapter, "runTurn").mockImplementation(
    async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
      prompts.push(input);
      const sessionId = input.providerSessionId ?? "promote-sess";
      input.emit({ kind: "session", providerSessionId: sessionId });
      return { finalText: "Parser streams tokens now.", providerSessionId: sessionId };
    },
  );

const call = (threadId: string, body?: unknown) =>
  apiRequest("POST", `/api/threads/${threadId}/promote-to-agent`, body).pipe(
    Effect.flatMap((res) =>
      Effect.promise(async () => ({ status: res!.status, json: (await res!.json()) as unknown })),
    ),
  );

describe("promote thread to Bot", () => {
  const temp = useTempDirs();

  it("keeps the thread's turns, checkout, and workers, seeds the Bot from the model, and upgrades the next turn", async () => {
    const { repo } = temp.gitRepo("scuttle-promote-");
    const inputs: HarnessTurnInput[] = [];
    const spy = mockClaude(inputs);
    const modelCalls: string[] = [];
    const model: PromotionModel = async ({ prompt }) => {
      modelCalls.push(prompt);
      return MODEL_REPLY;
    };
    try {
      await runApp(
        (events) =>
          Effect.gen(function* () {
            const { db } = yield* Sqlite.SqliteDatabase;
            const agents = yield* AgentService.AgentService;
            const threads = yield* ThreadService.ThreadService;
            const started = yield* startThread(repo, "widgets", "Rewrite the parser");
            yield* awaitTurn(events, { userMessage: "Rewrite the parser" });
            const before = readThreadById(db, started.thread.id)!;
            const child = yield* threads.createIdle({
              projectId: started.project.id,
              title: "Worker",
              runtime: "local",
              branch: "main",
              modelSelection: SONNET_4_5,
            });
            const delegationId = AgentDelegationId.make("del-1");
            insertDelegation(db, {
              id: delegationId,
              parentThreadId: before.id,
              childThreadId: child.id,
              role: "medium",
              kind: "task",
              title: "Child task",
              brief: "Do it",
              modelSelection: SONNET_4_5,
              status: "completed",
              bounceCount: 0,
              maxBounces: 3,
              createdAt: new Date().toISOString(),
            });
            expect(sessionToolNames({}).has("scuttle_delegate_task")).toBe(false);

            const result = yield* agents.promoteThread(before.id, {});

            expect(result.seedSource).toBe("model");
            expect(modelCalls).toHaveLength(1);
            expect(modelCalls[0]).toContain("Rewrite the parser");
            expect(result.agent).toMatchObject({
              primaryThreadId: before.id,
              name: "Parser Lead",
              purpose: "Owns the streaming parser rewrite.",
              runtime: before.runtime,
              modelSelection: before.modelSelection,
            });

            expect(result.agent.instructionsMd).toContain("## From This Thread");
            expect(result.agent.instructionsMd).toContain("Run `bun test` before pushing.");

            expect(result.seededMemories.map((m) => m.title)).toEqual([
              "Stream tokens",
              "Tests first",
            ]);
            expect(
              (yield* agents.listMemories(result.agent.id)).map((m) => m.pinned).sort(),
            ).toEqual([false, true]);

            expect((yield* agents.readScratchpad(result.agent.id)).content).toBe(
              "Next: handle trailing commas.",
            );

            expect(readDelegationByDelegationId(db, delegationId)?.agentId).toBe(result.agent.id);

            const detail = yield* agents.getDetail(result.agent.id);
            expect(detail.primaryThread.turns.map((t) => t.id)).toEqual(
              [...(yield* threads.getDetail(before.id)).turns].map((t) => t.id),
            );
            expect(detail.primaryThread.turns).toHaveLength(1);

            const after = readThreadById(db, before.id)!;
            expect(after).toMatchObject({
              branch: before.branch,
              cwd: before.cwd,
              runtime: before.runtime,
              title: before.title,
              providerSessionId: before.providerSessionId,
            });

            expect(
              events.some((e) => e.kind === "agent.upserted" && e.agent.id === result.agent.id),
            ).toBe(true);

            expect(events.filter((e) => e.kind === "agent.memory.upserted")).toHaveLength(2);

            const wrapped = wrapPromptForThread({
              db,
              thread: after,
              userPrompt: "Continue",
              apiBaseUrl: "http://127.0.0.1:1",
            });
            expect(wrapped.agentId).toBe(result.agent.id);
            expect(
              sessionToolNames({ agentId: wrapped.agentId }).has("scuttle_delegate_task"),
            ).toBe(true);

            inputs.length = 0;
            yield* agents.sendTurn(result.agent.id, { prompt: "Continue" });
            yield* awaitTurn(events, { userMessage: "Continue" });
            const next = inputs.at(-1)!;

            expect(next.providerSessionId).toBe(before.providerSessionId!);
            expect(next.prompt).toContain("<scuttle_agent_context>");
            expect(next.prompt).toContain("Stream tokens");
          }),
        layerWith(model),
      );
    } finally {
      spy.mockRestore();
    }
  });

  it("falls back to stored text when the model fails or returns junk", async () => {
    const { repo } = temp.gitRepo("scuttle-promote-");
    const spy = mockClaude();
    try {
      for (const model of [
        (async () => {
          throw new Error("provider down");
        }) as PromotionModel,
        (async () => "not json at all") as PromotionModel,
        (async () => undefined) as PromotionModel,
      ]) {
        await runApp(
          (events) =>
            Effect.gen(function* () {
              const agents = yield* AgentService.AgentService;
              const started = yield* startThread(repo, "widgets", "Rewrite the parser to stream");
              yield* awaitTurn(events, { userMessage: "Rewrite the parser to stream" });
              const result = yield* agents.promoteThread(started.thread.id, {});

              expect(result.seedSource).toBe("fallback");
              expect(result.agent.name).toBe(started.thread.title);
              expect(result.agent.purpose).toBe("Rewrite the parser to stream");
              expect(result.seededMemories.length).toBeGreaterThanOrEqual(1);
              expect(result.seededMemories.length).toBeLessThanOrEqual(2);
              expect((yield* agents.readScratchpad(result.agent.id)).content).toContain(
                "Parser streams tokens now.",
              );
            }),
          layerWith(model),
        );
      }
    } finally {
      spy.mockRestore();
    }
  });

  it("skips seeding when asked or when the thread has no history, and honors explicit name and purpose", async () => {
    const { repo } = temp.gitRepo("scuttle-promote-");
    const spy = mockClaude();
    let modelCalls = 0;
    const model: PromotionModel = async () => {
      modelCalls += 1;
      return MODEL_REPLY;
    };
    try {
      await runApp(
        (events) =>
          Effect.gen(function* () {
            const agents = yield* AgentService.AgentService;
            const threads = yield* ThreadService.ThreadService;
            const started = yield* startThread(repo, "widgets", "Rewrite the parser");
            yield* awaitTurn(events, { userMessage: "Rewrite the parser" });
            const optedOut = yield* agents.promoteThread(started.thread.id, {
              seedFromHistory: false,
              name: "  Parser Bot  ",
              purpose: "Mine",
            });

            expect(optedOut).toMatchObject({ seedSource: "none", seededMemories: [] });
            expect(optedOut.agent).toMatchObject({ name: "Parser Bot", purpose: "Mine" });
            expect((yield* agents.readScratchpad(optedOut.agent.id)).content).toBe("");
            expect(
              events.some(
                (e: ServerPushEvent) =>
                  e.kind === "thread.upserted" && e.thread.title === "Parser Bot",
              ),
            ).toBe(true);

            const idle = yield* threads.createIdle({
              projectId: started.project.id,
              title: "Empty",
              runtime: "local",
              branch: "main",
              modelSelection: SONNET_4_5,
            });
            const empty = yield* agents.promoteThread(idle.id, { purpose: "Fresh start" });

            expect(empty.seedSource).toBe("none");
            expect(empty.agent).toMatchObject({ name: "Empty", purpose: "Fresh start" });
            expect(modelCalls).toBe(0);
          }),
        layerWith(model),
      );
    } finally {
      spy.mockRestore();
    }
  });

  it("answers 404, 409, and 400 for threads that cannot be promoted, and 400 for a bad body", async () => {
    const { repo } = temp.gitRepo("scuttle-promote-");
    const gate = Promise.withResolvers<void>();
    const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(async (input) => {
      if (input.prompt.includes("Hold")) await gate.promise;
      return { finalText: "ok" };
    });
    try {
      await runApp(
        (events) =>
          Effect.gen(function* () {
            const agents = yield* AgentService.AgentService;
            const { db } = yield* Sqlite.SqliteDatabase;
            const started = yield* startThread(repo, "widgets", "First");
            yield* awaitTurn(events, { userMessage: "First" });

            expect((yield* call("missing-thread")).status).toBe(404);
            expect((yield* call(started.thread.id, { name: "x".repeat(121) })).status).toBe(400);

            const created = yield* call(started.thread.id, {});
            expect(created.status).toBe(201);
            const decoded = Schema.decodeUnknownSync(PromoteThreadToAgentResult)(created.json);
            const again = yield* call(started.thread.id, {});
            expect(again.status).toBe(409);
            expect(JSON.stringify(again.json)).toContain(decoded.agent.name);

            const second = yield* startThread(repo, "gadgets", "Hold this turn");
            yield* Effect.promise(() =>
              waitUntil(() => readThreadById(db, second.thread.id)?.status.kind === "running"),
            );
            const running = yield* call(second.thread.id, {});
            expect(running.status).toBe(409);
            expect(JSON.stringify(running.json)).toContain("Stop the running turn");
            gate.resolve();
            yield* awaitTurn(events, { id: second.turns[0]!.id });

            const worker = yield* startThread(repo, "gizmos", "Worker run");
            yield* awaitTurn(events, { userMessage: "Worker run" });
            const parent = yield* startThread(repo, "parents", "Parent run");
            yield* awaitTurn(events, { userMessage: "Parent run" });
            insertDelegation(db, {
              id: AgentDelegationId.make("del-worker"),
              parentThreadId: parent.thread.id,
              childThreadId: worker.thread.id,
              role: "medium",
              kind: "task",
              title: "Worker task",
              brief: "Do it",
              modelSelection: SONNET_4_5,
              status: "running",
              bounceCount: 0,
              maxBounces: 3,
              createdAt: new Date().toISOString(),
            });
            const asWorker = yield* call(worker.thread.id, {});
            expect(asWorker.status).toBe(400);
            expect(JSON.stringify(asWorker.json)).toContain("Worker task");
            expect(
              (yield* agents.list()).filter((a) => a.primaryThreadId === worker.thread.id),
            ).toEqual([]);
          }),
        layerWith(async () => undefined),
      );
    } finally {
      spy.mockRestore();
    }
  });
});
