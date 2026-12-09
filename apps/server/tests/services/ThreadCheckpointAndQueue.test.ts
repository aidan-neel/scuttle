import { afterEach, describe, expect, it, mock, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  ModelPerformanceSummary,
  ModelPerfRun,
  type QueuedTurn,
  RewindPreflight,
  RewindThreadResult,
  ThreadVisualization,
  VisualizationId,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { codexAdapter } from "../../src/providers/codexAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { checkpointWorkSettled } from "../../src/services/checkpointQueue.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as ModelPerformanceService from "../../src/services/ModelPerformanceService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import * as VisualizationStore from "../../src/services/VisualizationStore.ts";
import {
  apiRequest,
  awaitTurn,
  GPT_5_CODEX,
  runApp,
  SONNET_4_5,
  startThread,
} from "../support/appRun.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const APP_FILES = { "app.txt": "v0\n" };

describe("Thread checkpoints, rewind, queue/steer, telemetry, and visualizations", () => {
  const temp = useTempDirs();
  afterEach(() => mock.restore());

  it("captures baseline + post-turn checkpoints, records perf telemetry, and supports rewind with restoreFiles true/false and cwd safety guard", async () => {
    const { repo } = temp.gitRepo("scuttle-cq-", APP_FILES);
    let n = 0;
    spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input): Promise<HarnessTurnResult> => {
        n += 1;
        input.emit({ kind: "session", providerSessionId: `s-${n}` });
        await Bun.sleep(15);
        input.emit({ kind: "assistant.delta", text: `R${n}` });
        NodeFS.writeFileSync(NodePath.join(input.cwd, "app.txt"), `v${n}\n`);
        NodeFS.writeFileSync(NodePath.join(input.cwd, `step${n}.txt`), `${n}\n`);
        return {
          finalText: `R${n}`,
          providerSessionId: `s-${n}`,
          costUsd: 0.12,
          usage: { inputTokens: 200, outputTokens: 50, cacheReadTokens: 20 },
        };
      },
    );

    await runApp((events) =>
      Effect.gen(function* () {
        const bus = yield* EventBus.EventBus;
        const { db } = yield* Sqlite.SqliteDatabase;
        const threads = yield* ThreadService.ThreadService;
        const perf = yield* ModelPerformanceService.ModelPerformanceService;

        const created = yield* startThread(repo, "ckpt", "First");
        const tid = created.thread.id;
        const t1Id = created.turns[0]!.id;
        yield* awaitTurn(events, { userMessage: "First" });
        const t2 = yield* threads.sendTurn(tid, { prompt: "Second" });
        yield* awaitTurn(events, { userMessage: "Second" });
        yield* checkpointWorkSettled({ cwd: repo });

        VisualizationStore.upsertVisualization(
          db,
          {
            threadId: tid,
            turnId: t1Id,
            spec: { mode: "structured", title: "V1", blocks: [{ kind: "callout", body: "a" }] },
          },
          bus,
        );
        VisualizationStore.upsertVisualization(
          db,
          {
            threadId: tid,
            turnId: t2.id,
            spec: { mode: "structured", title: "V2", blocks: [{ kind: "callout", body: "b" }] },
          },
          bus,
        );

        const detail = yield* threads.getDetail(tid);
        expect(detail.checkpoints?.map((c) => c.ordinal)).toEqual([0, 1, 2]);
        expect(detail.checkpoints![0]!.turnId).toBeUndefined();
        expect(detail.checkpoints![1]!.filesChanged).toBe(2);
        expect(detail.checkpoints![2]!.filesChanged).toBe(2);
        expect(detail.visualizations?.map((v) => v.title)).toEqual(["V1", "V2"]);
        expect(events.filter((e) => e.kind === "checkpoint.created").length).toBe(3);
        expect(events.filter((e) => e.kind === "perf.recorded").length).toBe(2);

        const perf1 = yield* perf.getRunByTurnOrDelegation({ turnId: t1Id });
        expect(perf1?.firstTokenMs).toBeGreaterThanOrEqual(0);
        expect(perf1?.costUsd).toBe(0.12);

        const perfRes = yield* apiRequest("GET", "/api/performance?days=7");
        expect(perfRes?.status).toBe(200);
        const summary = Schema.decodeUnknownSync(ModelPerformanceSummary)(
          yield* Effect.promise(() => perfRes!.json()),
        );
        expect(summary.recentRuns.length).toBeGreaterThanOrEqual(2);

        const rateRes = yield* apiRequest("POST", "/api/performance/rate", {
          turnId: t1Id,
          category: "backend",
          score: 9,
          outcome: "pass",
        });
        expect(
          Schema.decodeUnknownSync(ModelPerfRun)(yield* Effect.promise(() => rateRes!.json()))
            .score,
        ).toBe(9);

        const other = yield* threads.createIdle({
          projectId: created.project.id,
          title: "Other",
          runtime: "local",
          branch: "main",
          modelSelection: SONNET_4_5,
        });
        const readPreflight = Effect.fn(function* () {
          const res = yield* apiRequest("GET", `/api/threads/${tid}/rewind-preflight`);
          expect(res?.status).toBe(200);
          return Schema.decodeUnknownSync(RewindPreflight)(
            yield* Effect.promise(() => res!.json()),
          );
        });
        expect(yield* readPreflight()).toEqual({
          checkoutSharedWith: { id: other.id, title: "Other" },
          workingTreeDiff: null,
          hasUncheckpointedEdits: false,
        });
        const guardErr = yield* threads
          .rewindThread(tid, { checkpointOrdinal: 1, restoreFiles: true })
          .pipe(Effect.flip);
        expect(guardErr.message).toContain("worktree");

        const noFiles = yield* threads.rewindThread(tid, {
          checkpointOrdinal: 1,
          restoreFiles: false,
        });
        expect(noFiles.filesRestored).toBe(false);
        expect(noFiles.restoredPrompt).toBe("Second");
        expect(noFiles.turns.map((t) => t.id)).toEqual([t1Id]);
        expect(noFiles.checkpoints.map((c) => c.ordinal)).toEqual([0, 1]);
        expect(noFiles.thread.providerSessionId).toBeUndefined();
        expect(NodeFS.existsSync(NodePath.join(repo, "step2.txt"))).toBe(true);
        expect((yield* threads.getDetail(tid)).visualizations?.map((v) => v.title)).toEqual(["V1"]);

        yield* threads.settle(other.id, true);
        expect(yield* readPreflight()).toEqual({
          checkoutSharedWith: null,
          workingTreeDiff: null,
          hasUncheckpointedEdits: false,
        });
        const rwRes = yield* apiRequest("POST", `/api/threads/${tid}/rewind`, {
          checkpointOrdinal: 0,
          restoreFiles: true,
        });
        expect(rwRes?.status).toBe(200);
        const rw = Schema.decodeUnknownSync(RewindThreadResult)(
          yield* Effect.promise(() => rwRes!.json()),
        );
        expect(rw.filesRestored).toBe(true);
        expect(rw.restoredPrompt).toBe("First");
        expect(rw.turns).toHaveLength(0);
        expect(rw.checkpoints.map((c) => c.ordinal)).toEqual([0]);
        expect(NodeFS.readFileSync(NodePath.join(repo, "app.txt"), "utf8")).toBe("v0\n");
        expect(NodeFS.existsSync(NodePath.join(repo, "step1.txt"))).toBe(false);
        expect(events.some((e) => e.kind === "thread.rewound" && e.checkpointOrdinal === 0)).toBe(
          true,
        );
        expect((yield* apiRequest("DELETE", `/api/performance/runs/${perf1!.id}`))?.status).toBe(
          204,
        );
      }),
    );
  });

  it("queues, edits, cancels, reorders, promotes into a steering turn, and auto-drains on completion/interruption", async () => {
    const { repo } = temp.gitRepo("scuttle-cq-", APP_FILES);
    const t1Started = Promise.withResolvers<void>();
    const prompts: string[] = [];

    spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
        prompts.push(input.prompt);
        if (!input.prompt.includes("Active"))
          return { finalText: "Done", providerSessionId: "s-1" };
        t1Started.resolve();
        await new Promise<void>((r) =>
          input.signal.addEventListener("abort", () => r(), { once: true }),
        );
        return { interrupted: true };
      },
    );
    spyOn(codexAdapter, "runTurn").mockImplementation(async (input: HarnessTurnInput) => {
      prompts.push(`codex:${input.prompt}`);
      return { finalText: "Codex drained", providerSessionId: "c-1" };
    });

    await runApp((events) =>
      Effect.gen(function* () {
        const threads = yield* ThreadService.ThreadService;
        const created = yield* startThread(repo, "queue", "Active");
        const tid = created.thread.id;
        yield* Effect.promise(() => t1Started.promise);

        const q1 = yield* threads.dispatchTurn(tid, { prompt: "QA", mode: "queue" });
        const q2 = yield* threads.dispatchTurn(tid, {
          prompt: "QB",
          mode: "queue",
          modelSelection: GPT_5_CODEX,
        });
        const q3 = yield* threads.dispatchTurn(tid, { prompt: "QC", mode: "queue" });
        if (q1.kind !== "queued" || q2.kind !== "queued" || q3.kind !== "queued") {
          throw new Error("Expected queued");
        }
        expect((yield* threads.listQueuedTurns(tid)).map((q) => q.prompt)).toEqual([
          "QA",
          "QB",
          "QC",
        ]);

        const patchRes = yield* apiRequest(
          "PATCH",
          `/api/threads/${tid}/queue/${q1.queuedTurn.id}`,
          {
            prompt: "QA2",
          },
        );
        expect(((yield* Effect.promise(() => patchRes!.json())) as QueuedTurn).prompt).toBe("QA2");
        expect(
          (yield* apiRequest("DELETE", `/api/threads/${tid}/queue/${q3.queuedTurn.id}`))?.status,
        ).toBe(204);

        yield* apiRequest("POST", `/api/threads/${tid}/queue/${q2.queuedTurn.id}/promote`);
        const listRes = yield* apiRequest("GET", `/api/threads/${tid}/queue`);
        expect(
          ((yield* Effect.promise(() => listRes!.json())) as QueuedTurn[]).map((q) => q.prompt),
        ).toEqual(["QB", "QA2"]);

        const promoted = yield* threads.promoteQueuedTurn(tid, q1.queuedTurn.id);
        if (promoted.kind !== "steered") throw new Error("Expected steered promote");
        expect(promoted.turn.userMessage).toBe("QA2");
        expect(promoted.turn.id).not.toBe(created.turns[0]!.id);
        expect((yield* threads.listQueuedTurns(tid)).map((q) => q.prompt)).toEqual(["QB"]);

        yield* awaitTurn(events, { userMessage: "Active" }, "interrupted");
        yield* awaitTurn(events, { userMessage: "QB" });
        expect(prompts.some((p) => p.includes("QA2"))).toBe(true);
        expect(prompts.some((p) => p.startsWith("codex:") && p.includes("QB"))).toBe(true);
        expect(yield* threads.listQueuedTurns(tid)).toHaveLength(0);

        const runAbort = (
          prompt: string,
          queued: string,
          act: Effect.Effect<void, unknown>,
          after: (getRan: () => boolean) => Effect.Effect<void, unknown>,
        ) =>
          Effect.gen(function* () {
            const started = Promise.withResolvers<void>();
            let ran = false;
            const s = spyOn(codexAdapter, "runTurn").mockImplementation(async (input) => {
              if (input.prompt.endsWith(queued)) {
                ran = true;
                return { finalText: "Drained" };
              }
              started.resolve();
              await new Promise<void>((r) =>
                input.signal.addEventListener("abort", () => r(), { once: true }),
              );
              return { interrupted: true };
            });
            try {
              yield* threads.dispatchTurn(tid, { prompt });
              yield* Effect.promise(() => started.promise);
              yield* threads.dispatchTurn(tid, { prompt: queued, mode: "queue" });
              yield* act;
              yield* after(() => ran);
            } finally {
              s.mockRestore();
            }
          });

        yield* runAbort("Hang 1", "After int", threads.interrupt(tid), () =>
          awaitTurn(events, { userMessage: "After int" }),
        );
        yield* runAbort("Hang 2", "Never", threads.remove(tid), (getRan) =>
          Effect.promise(() => Bun.sleep(40)).pipe(Effect.map(() => expect(getRan()).toBe(false))),
        );
      }),
    );
  });

  it("records perf telemetry on failed turns and persists visualizations via VisualizationStore + HTTP route", async () => {
    const { repo } = temp.gitRepo("scuttle-cq-", APP_FILES);
    spyOn(claudeAdapter, "runTurn").mockImplementation(async () => {
      throw new Error("Simulated failure");
    });

    await runApp((events) =>
      Effect.gen(function* () {
        const bus = yield* EventBus.EventBus;
        const { db } = yield* Sqlite.SqliteDatabase;
        const perf = yield* ModelPerformanceService.ModelPerformanceService;

        const created = yield* startThread(repo, "viz", "Fail");
        const tid = created.thread.id;
        const turnId = created.turns[0]!.id;
        yield* awaitTurn(events, { userMessage: "Fail" }, "failed");

        expect(yield* perf.getRunByTurnOrDelegation({ turnId })).not.toBeNull();
        expect(events.some((e) => e.kind === "perf.recorded" && e.run.turnId === turnId)).toBe(
          true,
        );

        const vid = VisualizationId.make("viz-1");
        VisualizationStore.upsertVisualization(
          db,
          {
            id: vid,
            threadId: tid,
            turnId,
            spec: {
              mode: "structured",
              title: "Init",
              blocks: [{ kind: "kpis", items: [{ label: "N", value: 3 }] }],
            },
          },
          bus,
        );
        const up = VisualizationStore.upsertVisualization(
          db,
          {
            id: vid,
            threadId: tid,
            title: "Upd",
            spec: { mode: "sandbox", title: "Upd", html: "<div>ok</div>", height: 240 },
          },
          bus,
        );
        expect(up.title).toBe("Upd");
        expect(events.filter((e) => e.kind === "viz.upserted").length).toBe(2);

        const vizRes = yield* apiRequest("GET", `/api/threads/${tid}/visualizations`);
        expect(vizRes?.status).toBe(200);
        const list = Schema.decodeUnknownSync(Schema.Array(ThreadVisualization))(
          yield* Effect.promise(() => vizRes!.json()),
        );
        expect(list.map((v) => v.title)).toEqual(["Upd"]);
        expect(VisualizationStore.deleteAfterTurn(db, tid, 0)).toBe(1);
        expect(VisualizationStore.listByThread(db, tid)).toHaveLength(0);
      }),
    );
  });
});
