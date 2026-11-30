import { afterEach, describe, expect, it, spyOn } from "bun:test";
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

let cleanup: () => Promise<void> = async () => undefined;
afterEach(() => cleanup());

const blockedRun = async () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-queued-kept-"));
  const gate = Promise.withResolvers<void>();
  const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(async () => {
    await gate.promise;
    return { finalText: "done" };
  });
  const runtime = ManagedRuntime.make(makeAppLayer({ dbPath: ":memory:" }));
  cleanup = async () => {
    await runtime.dispose();
    spy.mockRestore();
    NodeFS.rmSync(dir, { recursive: true, force: true });
  };
  return runtime.runPromise(
    Effect.gen(function* () {
      const { db } = yield* Sqlite.SqliteDatabase;
      const projects = yield* ProjectService.ProjectService;
      const providers = yield* ProviderService.ProviderService;
      const threads = yield* ThreadService.ThreadService;
      const project = yield* projects.create({ path: dir, name: "queued" });
      const { thread } = yield* threads.create({
        projectId: project.id,
        prompt: "First",
        runtime: "local",
        branch: "main",
        modelSelection: { providerId: CLAUDE, providerKind: "claude", model: "claude-opus-5-5" },
      });
      yield* Effect.promise(() => waitUntil(() => spy.mock.calls.length === 1));
      return {
        db,
        threadId: thread.id,
        finishRun: gate.resolve,
        runCount: () => spy.mock.calls.length,
        status: () => readThreadById(db, thread.id)?.status,
        queued: () => listQueuedTurnsByThread(db, thread.id).map((item) => item.prompt),
        send: (prompt: string, mode?: "queue") =>
          runtime.runPromise(
            threads.dispatchTurn(thread.id, { prompt, ...(mode === undefined ? {} : { mode }) }),
          ),
        setEnabled: (enabled: boolean) =>
          runtime.runPromise(providers.updateConfig(CLAUDE, { enabled })),
        sentPrompts: () =>
          db
            .query<{ readonly user_message: string }, [string]>(
              "SELECT user_message FROM turns WHERE thread_id = ? ORDER BY started_at, rowid",
            )
            .all(thread.id)
            .map((row) => row.user_message),
      };
    }),
  );
};

describe("a queued message whose provider can't start it", () => {
  it("keeps every message in order when the provider was disabled during the run", async () => {
    const run = await blockedRun();
    await run.send("One", "queue");
    await run.send("Two", "queue");
    await run.setEnabled(false);
    run.finishRun();
    await waitUntil(() => run.status()?.kind === "error");
    expect(run.queued()).toEqual(["One", "Two"]);
    expect(run.runCount()).toBe(1);
  });

  it("stays queued when the provider was removed during the run", async () => {
    const run = await blockedRun();
    await run.send("Keep me", "queue");
    run.db.query("DELETE FROM provider_configs WHERE id = ?").run(CLAUDE);
    run.finishRun();
    await waitUntil(() => run.status()?.kind === "error");
    expect(run.queued()).toEqual(["Keep me"]);
  });

  it("runs once the provider is back and the thread runs again", async () => {
    const run = await blockedRun();
    await run.send("One", "queue");
    await run.send("Two", "queue");
    await run.setEnabled(false);
    run.finishRun();
    await waitUntil(() => run.status()?.kind === "error");
    await run.setEnabled(true);
    await run.send("Again");
    await waitUntil(() => run.runCount() === 4 && run.status()?.kind === "idle");
    expect(run.queued()).toEqual([]);
    expect(run.sentPrompts()).toEqual(["First", "Again", "One", "Two"]);
  });
});
