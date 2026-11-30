import { spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { SendTurnInput, ThreadRuntime, TurnOrigin } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { handleApiRequest } from "../../src/httpRoutes.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ProviderService from "../../src/services/ProviderService.ts";
import * as threadLocation from "../../src/services/threadLocationUpdate.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { listQueuedTurnsByThread } from "../../src/services/threadQueueStore.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import { makeTempGitRepo } from "./gitRepo.ts";

const CLAUDE = ProviderId.make("claude");
const prepareLocation = threadLocation.applyPendingThreadLocation;

export const waitUntil = async (fn: () => boolean, ms = 6_000) => {
  for (let end = Date.now() + ms; Date.now() < end; await Bun.sleep(10)) if (fn()) return;
  throw new Error("Timed out waiting for condition.");
};

let cleanup: () => Promise<void> = async () => undefined;
export const disposeQueuedRun = () => cleanup();

/** A thread whose first run stays open until `finishRun`, on a real server layer and database. */
export const blockedRun = async () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-queued-"));
  let gate = Promise.withResolvers<void>();
  const adapter = spyOn(claudeAdapter, "runTurn").mockImplementation(async () => {
    await gate.promise;
    return { finalText: "done" };
  });
  const location = spyOn(threadLocation, "applyPendingThreadLocation");
  const worktreeRoot = NodePath.join(dir, "worktrees");
  const runtime = ManagedRuntime.make(makeAppLayer({ dbPath: ":memory:", worktreeRoot }));
  cleanup = async () => {
    await runtime.dispose();
    adapter.mockRestore();
    location.mockRestore();
    NodeFS.rmSync(dir, { recursive: true, force: true });
  };
  return runtime.runPromise(
    Effect.gen(function* () {
      const { db } = yield* Sqlite.SqliteDatabase;
      const projects = yield* ProjectService.ProjectService;
      const providers = yield* ProviderService.ProviderService;
      const threads = yield* ThreadService.ThreadService;
      const project = yield* projects.create({
        path: makeTempGitRepo(dir, "repo"),
        name: "queued",
      });
      const { thread } = yield* threads.create({
        projectId: project.id,
        prompt: "First",
        runtime: "local",
        branch: "main",
        modelSelection: { providerId: CLAUDE, providerKind: "claude", model: "claude-opus-5-5" },
      });
      yield* Effect.promise(() => waitUntil(() => adapter.mock.calls.length === 1));
      const status = () => readThreadById(db, thread.id)?.status;
      const items = () => listQueuedTurnsByThread(db, thread.id);
      return {
        db,
        threadId: thread.id,
        thread: () => readThreadById(db, thread.id),
        finishRun: () => gate.resolve(),
        /** Runs started from now on stay open until the next `finishRun`. */
        holdRuns: () => {
          gate = Promise.withResolvers<void>();
        },
        /** The next runtime preparation waits until the returned function is called. */
        holdNextPreparation: () => {
          const held = Promise.withResolvers<void>();
          location.mockImplementationOnce((deps, current) =>
            Effect.promise(() => held.promise).pipe(Effect.andThen(prepareLocation(deps, current))),
          );
          return held.resolve;
        },
        failNextPreparation: (detail: string) => {
          location.mockImplementationOnce(() => Effect.fail(detail));
        },
        preparations: () => location.mock.calls.length,
        runCount: () => adapter.mock.calls.length,
        status,
        items,
        queued: () => items().map((item) => item.prompt),
        queuedId: (prompt: string) => {
          const found = items().find((item) => item.prompt === prompt);
          if (!found) throw new Error(`"${prompt}" is not queued.`);
          return found.id;
        },
        send: (prompt: string, mode?: "queue") =>
          runtime.runPromise(
            threads.dispatchTurn(thread.id, { prompt, ...(mode === undefined ? {} : { mode }) }),
          ),
        queue: (input: SendTurnInput, origin: TurnOrigin) =>
          runtime.runPromise(
            threads.dispatchTurn(thread.id, { ...input, mode: "queue" }, { origin }),
          ),
        edit: (queuedId: string, prompt: string) =>
          runtime.runPromise(threads.editQueuedTurn(thread.id, queuedId, { prompt })),
        sendNext: (queuedId: string) =>
          runtime.runPromise(threads.promoteQueuedTurn(thread.id, queuedId)),
        postPromote: (queuedId: string) => {
          const url = new URL(
            `http://127.0.0.1/api/threads/${thread.id}/queue/${queuedId}/promote`,
          );
          return runtime.runPromise(
            handleApiRequest(new Request(url.href, { method: "POST" }), url),
          );
        },
        setRuntime: (next: ThreadRuntime) =>
          runtime.runPromise(threads.update(thread.id, { runtime: next })),
        setEnabled: (enabled: boolean) =>
          runtime.runPromise(providers.updateConfig(CLAUDE, { enabled })),
        removeProvider: () => db.query("DELETE FROM provider_configs WHERE id = ?").run(CLAUDE),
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

/** Leaves `prompts` queued on an errored thread because the provider went away mid-run. */
export const erroredRunWithQueue = async (...prompts: ReadonlyArray<string>) => {
  const run = await blockedRun();
  for (const prompt of prompts) await run.send(prompt, "queue");
  await run.setEnabled(false);
  run.finishRun();
  await waitUntil(() => run.status()?.kind === "error");
  return run;
};
