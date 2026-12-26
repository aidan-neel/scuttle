import type { Database } from "bun:sqlite";
import type { EnvironmentMovePreview, Thread } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { ACTIVE_STATUS_SQL } from "../agent/agentWorkStore.ts";
import type { GitService } from "../GitService.ts";
import { listQueuedTurnsByThread } from "../threadQueueStore.ts";
import { readThreadById } from "../threadStore.ts";
import type { RemoteEnvironmentClient } from "./remote/RemoteEnvironmentClient.ts";
import { EnvironmentMoveError, isBusy } from "./remote/threadHost.ts";

export interface MovePreviewDeps {
  readonly db: Database;
  readonly git: GitService["Service"];
  readonly client: RemoteEnvironmentClient["Service"];
  readonly activeRuns: ReadonlyMap<string, unknown>;
}

const countActiveWorkers = (db: Database, threadId: ThreadId) =>
  db
    .query<{ total: number }, [string]>(
      `SELECT COUNT(*) AS total FROM agent_delegations
       WHERE parent_thread_id = ? AND status IN ${ACTIVE_STATUS_SQL}`,
    )
    .get(threadId)?.total ?? 0;

const countQueuedWithAttachments = (db: Database, threadId: ThreadId) =>
  listQueuedTurnsByThread(db, threadId).filter(({ attachments }) => attachments?.length).length;

/** What a move would leave behind, read on the machine that has the thread now. */
export const makeMovePreview = ({ db, git, client, activeRuns }: MovePreviewDeps) => {
  const previewHere = Effect.fn("MovePreview.previewHere")(function* (thread: Thread) {
    const status = yield* git.status(thread.worktreePath ?? thread.cwd, { github: [], gitlab: [] });
    const isRepo = status.kind === "repo";

    return {
      kind: "ready",
      isRunning: activeRuns.has(thread.id) || isBusy(thread),
      activeWorkers: countActiveWorkers(db, thread.id),
      uncommittedFiles: isRepo ? status.files.length : 0,
      unpushedCommits: isRepo ? status.ahead : 0,
      queuedWithAttachments: countQueuedWithAttachments(db, thread.id),
    } satisfies EnvironmentMovePreview;
  });

  return Effect.fn("ThreadService.previewEnvironmentMove")(function* (threadId: ThreadId) {
    const thread = readThreadById(db, threadId);
    if (!thread) {
      return yield* new EnvironmentMoveError({
        reason: "not-found",
        detail: `Thread "${threadId}" was not found.`,
      });
    }
    const { environment, remoteThreadId } = thread;
    if (!environment || !remoteThreadId) return yield* previewHere(thread);

    return yield* client
      .previewMove(environment.id, remoteThreadId)
      .pipe(
        Effect.catch(() =>
          Effect.succeed<EnvironmentMovePreview>({ kind: "unreachable", environment }),
        ),
      );
  });
};
