import { afterEach, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnResult } from "../../src/providers/types.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";

describe("thread deletion during a turn", () => {
  const tempRoots: string[] = [];

  afterEach(() => {
    for (const dir of tempRoots.splice(0)) NodeFS.rmSync(dir, { recursive: true, force: true });
  });

  it("records no performance run for a turn that finishes after its thread was deleted", async () => {
    const root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-delete-perf-"));
    tempRoots.push(root);
    for (const args of [
      ["init", "-q", "-b", "main"],
      [
        "-c",
        "user.name=T",
        "-c",
        "user.email=t@example.com",
        "commit",
        "-q",
        "--allow-empty",
        "-m",
        "init",
      ],
    ]) {
      Bun.spawnSync(["git", ...args], { cwd: root });
    }

    let releaseTurn!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseTurn = resolve;
    });
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => {
      markStarted = resolve;
    });
    let returned = false;
    const claudeSpy = spyOn(claudeAdapter, "runTurn").mockImplementation(
      async (): Promise<HarnessTurnResult> => {
        markStarted();
        await gate;
        returned = true;
        return { finalText: "late", usage: { inputTokens: 10, outputTokens: 5 } };
      },
    );
    const runtime = ManagedRuntime.make(makeAppLayer({ dbPath: ":memory:" }));

    try {
      await runtime.runPromise(
        Effect.gen(function* () {
          const { db } = yield* Sqlite.SqliteDatabase;
          const projects = yield* ProjectService.ProjectService;
          const threads = yield* ThreadService.ThreadService;
          const project = yield* projects.create({ path: root, name: "perf" });
          const created = yield* threads.create({
            projectId: project.id,
            prompt: "Run long",
            runtime: "local",
            branch: "main",
            modelSelection: {
              providerId: ProviderId.make("claude"),
              providerKind: "claude",
              model: "claude-sonnet-5-5",
            },
          });
          yield* Effect.promise(() => started);

          yield* threads.remove(created.thread.id);
          releaseTurn();
          yield* Effect.promise(async () => {
            while (!returned) await Bun.sleep(5);
            await Bun.sleep(50);
          });

          const runs = db
            .query<{ readonly n: number }, [string]>(
              "SELECT COUNT(*) AS n FROM model_performance_runs WHERE thread_id = ?",
            )
            .get(created.thread.id);
          expect(runs?.n).toBe(0);
        }),
      );
    } finally {
      claudeSpy.mockRestore();
      await runtime.dispose();
    }
  });
});
