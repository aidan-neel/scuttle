import { afterEach, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { QueuedTurn, Thread } from "@scuttle/contracts";
import { ProjectId, ProviderId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { mergePendingSettings, stripAppliedSettings } from "../../src/services/threadUpdate.ts";

const SONNET = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude" as const,
  model: "claude-sonnet-5-5",
};
const OPUS = { ...SONNET, model: "claude-opus-5-5", effort: "high" as const };

const THREAD: Thread = {
  id: ThreadId.make("t1"),
  projectId: ProjectId.make("p1"),
  projectName: "widgets",
  title: "Thread",
  runtime: "local",
  branch: "main",
  cwd: "/tmp/widgets",
  modelSelection: SONNET,
  runtimeMode: "full-access",
  interactionMode: "default",
  status: { kind: "running", startedAt: "2026-11-29T00:00:00Z", phase: "working" },
  createdAt: "2026-11-29T00:00:00Z",
  updatedAt: "2026-11-29T00:00:00Z",
};

const waitUntil = async (fn: () => boolean, timeoutMs = 2_000) => {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fn()) return;
    await Bun.sleep(10);
  }
  throw new Error("Timed out waiting for condition.");
};

describe("pending thread settings", () => {
  const tempRoots: string[] = [];

  afterEach(() => {
    for (const dir of tempRoots.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
  });

  it("merges changes over earlier pending values and drops values equal to the live thread", () => {
    const first = mergePendingSettings(THREAD, {
      modelSelection: OPUS,
      runtimeMode: "approval-required",
    });
    expect(first).toEqual({ modelSelection: OPUS, runtimeMode: "approval-required" });
    const withPending: Thread =
      first === undefined ? THREAD : { ...THREAD, pendingSettings: first };
    expect(
      mergePendingSettings(withPending, { runtimeMode: "full-access", branch: "dev" }),
    ).toEqual({
      modelSelection: OPUS,
      branch: "dev",
    });
    expect(
      mergePendingSettings(withPending, { modelSelection: SONNET, runtimeMode: "full-access" }),
    ).toBe(undefined);
  });

  it("drops a queued turn's settings snapshot only for settings the user changed afterwards", () => {
    const queued: QueuedTurn = {
      id: "q1",
      threadId: THREAD.id,
      prompt: "Next",
      position: 0,
      modelSelection: SONNET,
      runtimeMode: "full-access",
      status: "queued",
      createdAt: "2026-11-29T00:00:00Z",
      updatedAt: "2026-11-29T00:00:00Z",
    };
    expect(stripAppliedSettings(queued, { modelSelection: OPUS })).toEqual({
      id: "q1",
      threadId: THREAD.id,
      prompt: "Next",
      position: 0,
      runtimeMode: "full-access",
      status: "queued",
      createdAt: "2026-11-29T00:00:00Z",
      updatedAt: "2026-11-29T00:00:00Z",
    });
    expect(stripAppliedSettings(queued, undefined)).toBe(queued);
  });

  it("saves a mid-turn model change without touching the running turn and uses it for the next turn, even after a failure", async () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-pending-"));
    tempRoots.push(root);
    Bun.spawnSync(["git", "init", "-q", "-b", "main"], { cwd: root });

    const seen: Array<{ readonly model: string; readonly effort: string | undefined }> = [];
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    const claudeSpy = spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
        seen.push({ model: input.model, effort: input.effort });
        if (seen.length === 1) {
          await firstGate;
          throw new Error("provider crashed");
        }
        return { finalText: "Done", providerSessionId: `sess-${seen.length}` };
      },
    );
    const runtime = ManagedRuntime.make(makeAppLayer({ dbPath: ":memory:" }));
    try {
      await runtime.runPromise(
        Effect.gen(function* () {
          const projects = yield* ProjectService.ProjectService;
          const threads = yield* ThreadService.ThreadService;
          const project = yield* projects.create({ path: root, name: "widgets" });
          const created = yield* threads.create({
            projectId: project.id,
            prompt: "First",
            runtime: "local",
            branch: "main",
            modelSelection: SONNET,
          });
          yield* Effect.promise(() => waitUntil(() => seen.length === 1));

          const midRun = yield* threads.update(created.thread.id, { modelSelection: OPUS });
          expect(midRun.modelSelection).toEqual(SONNET);
          expect(midRun.pendingSettings).toEqual({ modelSelection: OPUS });

          releaseFirst();
          yield* Effect.promise(() =>
            waitUntil(() => {
              const detail = Effect.runSync(
                threads.getDetail(created.thread.id).pipe(Effect.orDie),
              );
              return detail.thread.status.kind !== "running";
            }),
          );
          const afterFailure = yield* threads.getDetail(created.thread.id);
          expect(afterFailure.thread.pendingSettings).toEqual({ modelSelection: OPUS });

          yield* threads.sendTurn(created.thread.id, { prompt: "Second" });
          yield* Effect.promise(() => waitUntil(() => seen.length === 2));
          expect(seen).toEqual([
            { model: "claude-sonnet-5-5", effort: undefined },
            { model: "claude-opus-5-5", effort: "high" },
          ]);
          const applied = yield* threads.getDetail(created.thread.id);
          expect(applied.thread.modelSelection).toEqual(OPUS);
          expect(applied.thread.pendingSettings).toBeUndefined();
        }),
      );
    } finally {
      claudeSpy.mockRestore();
      await runtime.dispose();
    }
  });
});
