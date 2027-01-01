import * as NodeFS from "node:fs";
import type {
  ThreadWorktreeStatus,
  WorktreeHandoffInput,
  WorktreeHandoffResult,
} from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as ProjectService from "./ProjectService.ts";
import * as ThreadService from "./ThreadService.ts";
import { readThreadById } from "./threadStore.ts";
import { canonicalPath, describeSetupFailure } from "./worktree/gitWorktree.ts";
import * as WorktreeService from "./WorktreeService.ts";

const { WorktreeServiceError } = WorktreeService;

export class ThreadWorktreeService extends Context.Service<
  ThreadWorktreeService,
  {
    readonly status: (
      threadId: ThreadId,
    ) => Effect.Effect<ThreadWorktreeStatus, WorktreeService.WorktreeServiceError>;
    readonly handoff: (
      threadId: ThreadId,
      input: WorktreeHandoffInput,
    ) => Effect.Effect<WorktreeHandoffResult, WorktreeService.WorktreeServiceError>;
  }
>()("scuttle/server/ThreadWorktreeService") {}

const make = Effect.gen(function* () {
  const { db } = yield* Sqlite.SqliteDatabase;
  const projects = yield* ProjectService.ProjectService;
  const threads = yield* ThreadService.ThreadService;
  const worktrees = yield* WorktreeService.WorktreeService;

  const requireThreadAndProject = Effect.fn("ThreadWorktreeService.requireThreadAndProject")(
    function* (threadId: ThreadId) {
      const thread = readThreadById(db, threadId);
      if (thread === null) {
        return yield* new WorktreeServiceError({
          reason: "not-found",
          detail: `Thread "${threadId}" was not found.`,
        });
      }
      const project = yield* projects
        .get(thread.projectId)
        .pipe(
          Effect.mapError(
            (err) => new WorktreeServiceError({ reason: "not-found", detail: err.message }),
          ),
        );
      return { thread, project };
    },
  );

  const status = Effect.fn("ThreadWorktreeService.status")(function* (threadId: ThreadId) {
    const { thread, project } = yield* requireThreadAndProject(threadId);
    const path = thread.runtime === "worktree" ? (thread.worktreePath ?? null) : null;
    const checkout = path ?? thread.cwd;
    const exists = NodeFS.existsSync(checkout);
    const [settings, changed, restorable] = yield* Effect.all(
      [
        worktrees.getSettings(),
        exists ? worktrees.changedFiles(checkout) : Effect.succeed([]),
        path !== null && !exists
          ? worktrees.restorable(project, path, thread.branch)
          : Effect.succeed(false),
      ],
      { concurrency: "unbounded" },
    );
    const slot = path === null ? null : worktrees.slotFor(path);
    return {
      attached: path !== null,
      path,
      exists,
      branch: thread.branch,
      projectRoot: project.path,
      startFromOriginDefault: settings.startFromOrigin,
      dirty: changed.length > 0,
      ownedByThread: path !== null && worktrees.ownedByThread(path, thread.id),
      changedFileCount: changed.length,
      changedFiles: changed.slice(0, 20),
      cwd: thread.cwd,
      movesAtNextTurn: path !== null && exists && canonicalPath(thread.cwd) !== canonicalPath(path),
      restorable,
      ...(slot !== null ? { slot } : {}),
    };
  });

  const handoff = Effect.fn("ThreadWorktreeService.handoff")(function* (
    threadId: ThreadId,
    input: WorktreeHandoffInput,
  ) {
    const { thread, project } = yield* requireThreadAndProject(threadId);
    const currentWorktree =
      thread.runtime === "worktree" ? (thread.worktreePath ?? thread.cwd) : null;
    if (currentWorktree !== null && NodeFS.existsSync(currentWorktree)) {
      return yield* new WorktreeServiceError({
        reason: "conflict",
        detail: `Thread is already in worktree ${currentWorktree}.`,
      });
    }
    const startsClean = input.baseRef !== undefined || input.startFromOrigin === true;
    if (
      input.restore === true &&
      (currentWorktree === null || input.branch !== undefined || startsClean)
    ) {
      return yield* new WorktreeServiceError({
        reason: "invalid",
        detail:
          "restore recreates a worktree thread's missing worktree on its own branch; it takes no branch, baseRef, or startFromOrigin.",
      });
    }
    if (currentWorktree !== null && input.restore !== true)
      yield* worktrees.release(project.path, currentWorktree, thread.id, { discardChanges: false });
    const created =
      currentWorktree !== null && input.restore === true
        ? yield* worktrees.restore({
            project,
            worktreePath: currentWorktree,
            branch: thread.branch,
            runSetupScript: input.runSetupScript !== false,
          })
        : yield* worktrees.provision({
            project,
            baseBranch: thread.branch || project.defaultBranch,
            titleHint: thread.title,
            threadId: thread.id,
            branch: input.branch,
            baseRef: input.baseRef,
            startFromOrigin: input.startFromOrigin,
            carryChanges: currentWorktree === null && !startsClean,
            runSetupScript: input.runSetupScript !== false,
          });
    yield* projects.invalidateBranches;
    const moved = yield* threads
      .update(thread.id, { runtime: "worktree", worktreePath: created.worktreePath })
      .pipe(
        Effect.tapError(() =>
          created.carriedChanges
            ? Effect.void
            : worktrees.release(project.path, created.worktreePath, thread.id, {
                discardChanges: true,
              }),
        ),
        Effect.mapError(
          (err) =>
            new WorktreeServiceError({
              reason: "conflict",
              detail: created.carriedChanges
                ? `Created worktree ${created.worktreePath} with your local changes, but the thread could not move into it: ${err.message}`
                : `Could not move the thread into a new worktree, so it was removed: ${err.message}`,
            }),
        ),
      );
    const setupFailure = created.setup ? describeSetupFailure(created.setup) : null;
    return {
      thread: moved,
      worktreePath: created.worktreePath,
      branch: created.branch,
      startedFromOrigin: created.startedFromOrigin,
      carriedChanges: created.carriedChanges,
      movesAtNextTurn: moved.cwd !== created.worktreePath,
      isolation: created.isolation,
      ...(created.setup !== undefined ? { setup: created.setup } : {}),
      ...(setupFailure !== null
        ? { warnings: [{ code: "setup_failed" as const, message: setupFailure }] }
        : {}),
    };
  });

  return ThreadWorktreeService.of({ status, handoff });
});

export const layer = Layer.effect(ThreadWorktreeService, make);
