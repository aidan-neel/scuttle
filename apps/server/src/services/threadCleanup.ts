import type { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import type { Thread } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import { ABORTED_RUN_WAIT_MS } from "../providers/processTermination.ts";
import { listThreadAttachmentIds } from "./attachmentReferences.ts";
import { pruneAttachments } from "./AttachmentService.ts";
import type * as CheckpointService from "./CheckpointService.ts";
import type * as EventBus from "./EventBus.ts";
import { readThreadById } from "./threadStore.ts";
import type { ActiveRun } from "./turnRunner.ts";
import type * as WorktreeService from "./WorktreeService.ts";

interface ThreadCleanupRow {
  readonly thread_id: string;
  readonly project_path: string | null;
  readonly cwd: string;
  readonly worktree_path: string | null;
}

interface ThreadCleanupDeps {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly worktrees: WorktreeService.WorktreeService["Service"];
  readonly checkpointService: CheckpointService.CheckpointService["Service"];
  readonly activeRuns: ReadonlyMap<string, ActiveRun>;
  readonly interrupt: (threadId: ThreadId) => Effect.Effect<void>;
}

const nextCleanup = (db: Database): ThreadCleanupRow | null =>
  db
    .query<ThreadCleanupRow, []>(
      "SELECT thread_id, project_path, cwd, worktree_path FROM thread_cleanups ORDER BY rowid LIMIT 1",
    )
    .get();

const queueCleanup = (db: Database, thread: Thread) =>
  db.transaction(() => {
    db.query(
      `INSERT OR REPLACE INTO thread_cleanups (thread_id, project_path, cwd, worktree_path)
       VALUES (?, (SELECT path FROM projects WHERE id = ?), ?, ?)`,
    ).run(thread.id, thread.projectId, thread.cwd, thread.worktreePath ?? null);
    db.query("DELETE FROM threads WHERE id = ?").run(thread.id);
  })();

/**
 * Deletes threads at once and leaves the slow git work to a queue that survives a restart.
 * A worktree with uncommitted changes stays, as it does when a thread is deleted on its own.
 */
export const makeThreadCleanup = Effect.fn("threadCleanup.make")(function* (
  deps: ThreadCleanupDeps,
) {
  const { db } = deps;
  const scope = yield* Effect.scope;
  const oneAtATime = Semaphore.makeUnsafe(1);
  const endingRuns = new Map<string, Promise<void>>();

  const clean = Effect.fn("threadCleanup.clean")(function* (row: ThreadCleanupRow) {
    const ending = endingRuns.get(row.thread_id);
    if (ending) {
      yield* Effect.promise(() => Promise.race([ending, Bun.sleep(ABORTED_RUN_WAIT_MS)]));
      endingRuns.delete(row.thread_id);
    }
    // Git needs a directory to run in, so the refs go before the worktree is released.
    yield* deps.checkpointService
      .deleteThreadCheckpoints({
        cwd: NodeFS.existsSync(row.cwd) ? row.cwd : (row.project_path ?? row.cwd),
        threadId: row.thread_id,
      })
      .pipe(Effect.ignore);
    if (row.worktree_path !== null && row.project_path !== null) {
      yield* deps.worktrees.release(row.project_path, row.worktree_path, row.thread_id, {
        discardChanges: false,
      });
    }
  });

  const drain = oneAtATime.withPermits(1)(
    Effect.gen(function* () {
      for (let row = nextCleanup(db); row !== null; row = nextCleanup(db)) {
        const { thread_id: threadId } = row;
        // A thread that was moved back here since then still needs its files.
        if (readThreadById(db, threadId) === null) {
          yield* clean(row).pipe(
            Effect.catch((error) =>
              Effect.logWarning(`Files of removed thread ${threadId} were not cleaned up`, error),
            ),
            Effect.catchDefect((defect) =>
              Effect.logWarning(`Files of removed thread ${threadId} were not cleaned up`, defect),
            ),
          );
        }
        db.query("DELETE FROM thread_cleanups WHERE thread_id = ?").run(threadId);
      }
    }),
  );

  const removeInBackground = Effect.fn("threadCleanup.removeInBackground")(function* (
    threadIds: ReadonlyArray<ThreadId>,
  ) {
    const imageIds = listThreadAttachmentIds(db, threadIds);
    for (const threadId of threadIds) {
      const thread = readThreadById(db, threadId);
      if (thread === null) continue;
      const active = deps.activeRuns.get(threadId);
      if (active) endingRuns.set(threadId, active.donePromise);
      yield* deps.interrupt(threadId);
      queueCleanup(db, thread);
      deps.eventBus.publishSync({ kind: "thread.deleted", threadId });
    }
    yield* pruneAttachments(db, imageIds);
    yield* Effect.forkIn(drain, scope);
  });

  yield* Effect.forkIn(drain, scope);

  return { removeInBackground, cleanupsSettled: drain };
});
