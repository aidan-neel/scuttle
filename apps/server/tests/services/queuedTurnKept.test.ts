import { describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ProviderService from "../../src/services/ProviderService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { listQueuedTurnsByThread } from "../../src/services/threadQueueStore.ts";
import { readThreadById } from "../../src/services/threadStore.ts";

const CLAUDE = ProviderId.make("claude");

const waitUntil = async (fn: () => boolean, ms = 6_000) => {
  for (let end = Date.now() + ms; Date.now() < end; await Bun.sleep(10)) if (fn()) return;
  throw new Error("Timed out waiting for condition.");
};

describe("a queued message whose provider can't start it", () => {
  it("stays queued when the provider was disabled during the run", async () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-queued-kept-"));
    const gate = Promise.withResolvers<void>();
    const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(async () => {
      await gate.promise;
      return { finalText: "done" };
    });
    const runtime = ManagedRuntime.make(makeAppLayer({ dbPath: ":memory:" }));
    try {
      await runtime.runPromise(
        Effect.gen(function* () {
          const { db } = yield* Sqlite.SqliteDatabase;
          const projects = yield* ProjectService.ProjectService;
          const providers = yield* ProviderService.ProviderService;
          const threads = yield* ThreadService.ThreadService;
          const project = yield* projects.create({ path: dir, name: "queued" });
          const created = yield* threads.create({
            projectId: project.id,
            prompt: "First",
            runtime: "local",
            branch: "main",
            modelSelection: {
              providerId: CLAUDE,
              providerKind: "claude",
              model: "claude-opus-5-5",
            },
          });
          const threadId = created.thread.id;
          yield* Effect.promise(() => waitUntil(() => spy.mock.calls.length === 1));
          yield* threads.dispatchTurn(threadId, { prompt: "Keep me", mode: "queue" });
          yield* providers.updateConfig(CLAUDE, { enabled: false });
          gate.resolve();
          yield* Effect.promise(() =>
            waitUntil(() => readThreadById(db, threadId)?.status.kind === "error"),
          );
          expect(listQueuedTurnsByThread(db, threadId).map((item) => item.prompt)).toEqual([
            "Keep me",
          ]);
        }),
      );
    } finally {
      await runtime.dispose();
      spy.mockRestore();
      NodeFS.rmSync(dir, { recursive: true, force: true });
    }
  });
});
