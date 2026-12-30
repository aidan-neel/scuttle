import type { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import {
  type CreateThreadInput,
  type EnvironmentBinding,
  type Project,
  THREAD_TITLE_MAX_LENGTH,
  type Thread,
  type ThreadRuntime,
  type ThreadStatus,
} from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as EventBus from "./EventBus.ts";
import type * as GitService from "./GitService.ts";
import { makeScratchFolder } from "./scratchFolder.ts";
import { insertThreadRow } from "./threadStore.ts";
import { canonicalPath } from "./worktree/gitWorktree.ts";
import type * as WorktreeService from "./WorktreeService.ts";

interface ThreadLocationUpdate {
  readonly runtime: ThreadRuntime;
  readonly branch: string;
  readonly worktreePath: string | null;
  readonly cwd: string;
  readonly resetSession: boolean;
}

type Worktrees = WorktreeService.WorktreeService["Service"];

export const resolveThreadLocation = (input: {
  readonly existing: Thread;
  readonly project: Project;
  readonly nextRuntime: ThreadRuntime;
  readonly requestedBranch: string | undefined;
  readonly requestedWorktreePath?: string | undefined;
  readonly startFromOrigin?: boolean | undefined;
  readonly git: GitService.GitService["Service"];
  readonly worktrees: Worktrees;
}): Effect.Effect<ThreadLocationUpdate, string> =>
  Effect.gen(function* () {
    const { existing, project, nextRuntime, requestedBranch, git, worktrees } = input;
    const requestedPath = input.requestedWorktreePath;
    const switchesWorktree =
      nextRuntime === "worktree" &&
      requestedPath !== undefined &&
      canonicalPath(requestedPath) !== canonicalPath(existing.cwd);
    if (nextRuntime === existing.runtime && !switchesWorktree) {
      return {
        runtime: existing.runtime,
        branch: requestedBranch?.trim() || existing.branch,
        worktreePath: existing.worktreePath ?? null,
        cwd: existing.cwd,
        resetSession: false,
      };
    }

    if (nextRuntime === "worktree") {
      if (requestedPath !== undefined) {
        const attached = yield* worktrees
          .resolveAttached(project, requestedPath)
          .pipe(Effect.mapError((err) => err.message));
        return {
          runtime: "worktree",
          branch: attached.branch,
          worktreePath: attached.path,
          cwd: attached.path,
          resetSession: true,
        };
      }
      if (existing.worktreePath && NodeFS.existsSync(existing.worktreePath)) {
        const inspected = yield* git.inspectRepo(existing.worktreePath);
        return {
          runtime: "worktree",
          branch: requestedBranch?.trim() || inspected.currentBranch,
          worktreePath: existing.worktreePath,
          cwd: existing.worktreePath,
          resetSession: true,
        };
      }
      const created = yield* worktrees
        .provision({
          project,
          baseBranch: requestedBranch?.trim() || existing.branch,
          titleHint: existing.title,
          threadId: existing.id,
          startFromOrigin: input.startFromOrigin,
        })
        .pipe(Effect.mapError((err) => err.message));
      return {
        runtime: "worktree",
        branch: created.branch,
        worktreePath: created.worktreePath,
        cwd: created.worktreePath,
        resetSession: true,
      };
    }

    const inspected = yield* git.inspectRepo(project.path);
    return {
      runtime: "local",
      branch: requestedBranch?.trim() || inspected.currentBranch,
      worktreePath: existing.worktreePath ?? null,
      cwd: project.path,
      resetSession: true,
    };
  });

const initialLocation = (input: {
  readonly worktrees: Worktrees;
  readonly project: Project;
  readonly threadId: ThreadId;
  readonly title: string;
  readonly branch: string;
  readonly setupWorktree: boolean;
  readonly requireBase: boolean | undefined;
  readonly headBranch: string | undefined;
  readonly worktreePath: string | undefined;
  readonly startFromOrigin: boolean | undefined;
}): Effect.Effect<{ cwd: string; branch: string; worktreePath?: string }, string> => {
  if (input.worktreePath !== undefined) {
    return input.worktrees.resolveAttached(input.project, input.worktreePath).pipe(
      Effect.map((wt) => ({ cwd: wt.path, branch: wt.branch, worktreePath: wt.path })),
      Effect.mapError((err) => err.message),
    );
  }
  if (!input.setupWorktree) {
    return Effect.succeed({ cwd: input.project.path, branch: input.branch });
  }
  return input.worktrees
    .provision({
      project: input.project,
      baseBranch: input.branch,
      requireBase: input.requireBase,
      branch: input.headBranch,
      titleHint: input.title,
      threadId: input.threadId,
      startFromOrigin: input.startFromOrigin,
    })
    .pipe(
      Effect.map((wt) => ({
        cwd: wt.worktreePath,
        branch: wt.branch,
        worktreePath: wt.worktreePath,
      })),
      Effect.mapError((err) => err.message),
    );
};

export const createThreadWithLocation = (input: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly worktrees: Worktrees;
  readonly project: Project;
  readonly title: string;
  readonly runtime: CreateThreadInput["runtime"];
  readonly branch: string;
  readonly modelSelection: CreateThreadInput["modelSelection"];
  readonly runtimeMode?: CreateThreadInput["runtimeMode"];
  readonly interactionMode?: CreateThreadInput["interactionMode"];
  readonly plannedWorktree?: import("./worktree/worktreeInputs.ts").PlannedLocation | undefined;
  readonly setupWorktree?: boolean;
  readonly requireBase?: boolean | undefined;
  readonly headBranch?: string | undefined;
  readonly worktreePath?: string | undefined;
  readonly startFromOrigin?: boolean | undefined;
  readonly compactAtTokens?: number | undefined;
  readonly environment: EnvironmentBinding | null;
  readonly spawned?: boolean | undefined;
  readonly initialStatus: ThreadStatus;
}): Effect.Effect<Thread, string> =>
  Effect.gen(function* () {
    const threadId = input.plannedWorktree?.threadId ?? ThreadId.make(crypto.randomUUID());
    const runtime = input.project.isScratch ? "local" : input.runtime;
    const isWorktree = runtime === "worktree";
    if (input.project.isScratch && input.environment === null) {
      yield* makeScratchFolder(input.project.path);
    }
    if (isWorktree && input.environment !== null) {
      return yield* Effect.fail(
        `Worktrees need this machine. Pick Local to start a thread on ${input.environment.name}.`,
      );
    }
    const location =
      isWorktree && input.plannedWorktree
        ? { ...input.plannedWorktree, cwd: input.plannedWorktree.worktreePath }
        : yield* initialLocation({
            worktrees: input.worktrees,
            project: input.project,
            threadId,
            title: input.title,
            branch: input.branch,
            requireBase: input.requireBase,
            setupWorktree: isWorktree && input.setupWorktree === true,
            headBranch: input.headBranch,
            worktreePath: isWorktree ? input.worktreePath : undefined,
            startFromOrigin: input.startFromOrigin,
          });

    const now = new Date().toISOString();
    const thread = insertThreadRow(input.db, {
      id: threadId,
      projectId: input.project.id,
      projectName: input.project.name,
      title: input.title.trim().slice(0, THREAD_TITLE_MAX_LENGTH) || input.project.name,
      runtime,
      branch: location.branch,
      ...(location.worktreePath ? { worktreePath: location.worktreePath } : {}),
      cwd: location.cwd,
      modelSelection: input.modelSelection,
      runtimeMode: input.runtimeMode ?? "full-access",
      interactionMode: input.interactionMode ?? "default",
      status: input.initialStatus,
      compactAtTokens: input.compactAtTokens,
      environment: input.environment ?? undefined,
      spawned: input.spawned,
      now,
    });
    if (!thread) {
      return yield* Effect.fail("Failed to persist thread.");
    }
    input.eventBus.publishSync({ kind: "thread.upserted", thread });
    return thread;
  });
