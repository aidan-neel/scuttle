import type { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import type {
  Project,
  Thread,
  ThreadRuntime,
  ThreadStatus,
  UpdateThreadInput,
} from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { checkpointWorkSettled } from "./checkpointQueue.ts";
import { warmRepoContext } from "./contextScan/RepoContextScanService.ts";
import * as Semaphore from "effect/Semaphore";
import { readAgentByPrimaryThreadId } from "./agent/agentStore.ts";
import type * as EventBus from "./EventBus.ts";
import type * as GitService from "./GitService.ts";
import type * as ProjectService from "./ProjectService.ts";
import { maybeRolloverThreadSession } from "./threadCompaction.ts";
import { resolveThreadLocation } from "./threadRuntime.ts";
import { readThreadActiveRuntime, readThreadById, updateThreadRow } from "./threadStore.ts";
import type { ActiveRun } from "./turnRunner.ts";
import { canonicalPath } from "./worktree/gitWorktree.ts";
import type * as WorktreeService from "./WorktreeService.ts";

export const hasPendingThreadLocation = (db: Database, threadId: string): boolean =>
  readThreadActiveRuntime(db, threadId) !== null;

export const refreshLocalThreadBranch = Effect.fn("threadLocationUpdate.refreshLocalThreadBranch")(
  function* (
    deps: Pick<PendingLocationDeps, "db" | "eventBus" | "git" | "projects">,
    threadId: ThreadId,
  ) {
    const { db, eventBus, git, projects } = deps;
    const thread = readThreadById(db, threadId);
    if (thread?.runtime !== "local" || hasPendingThreadLocation(db, threadId)) return;

    const branch =
      (yield* git.currentBranch(thread.cwd)) ??
      (yield* projects.get(thread.projectId)).defaultBranch;
    if (branch === thread.branch) return;

    const { changes } = db
      .query(
        `UPDATE threads SET branch = ?
       WHERE id = ? AND runtime = 'local' AND active_runtime IS NULL AND cwd = ? AND branch = ?`,
      )
      .run(branch, thread.id, thread.cwd, thread.branch);
    if (changes === 0) return;

    const updated = readThreadById(db, threadId);
    if (updated) eventBus.publishSync({ kind: "thread.upserted", thread: updated });
  },
);

const normalizeCompactAt = (value: number | null | undefined, current: number | undefined) =>
  value === undefined
    ? (current ?? null)
    : value !== null && Number.isFinite(value) && value > 0
      ? Math.round(value)
      : null;

const deferredBranch = (input: {
  readonly existing: Thread;
  readonly project: Project;
  readonly nextRuntime: ThreadRuntime;
  readonly requestedBranch: string | undefined;
  readonly git: GitService.GitService["Service"];
}): Effect.Effect<string> => {
  const { existing, nextRuntime, requestedBranch, git } = input;
  const requested = requestedBranch?.trim();
  if (requested) return Effect.succeed(requested);
  if (nextRuntime === existing.runtime) return Effect.succeed(existing.branch);
  const inspectPath =
    nextRuntime === "local"
      ? input.project.path
      : existing.worktreePath && NodeFS.existsSync(existing.worktreePath)
        ? existing.worktreePath
        : null;
  if (inspectPath === null) return Effect.succeed(existing.branch);
  return git.inspectRepo(inspectPath).pipe(Effect.map((repo) => repo.currentBranch));
};

export const updateThreadState = Effect.fn("threadLocationUpdate.updateThreadState")(
  function* (deps: {
    readonly db: Database;
    readonly eventBus: EventBus.EventBus["Service"];
    readonly git: GitService.GitService["Service"];
    readonly worktrees: WorktreeService.WorktreeService["Service"];
    readonly activeRuns: ReadonlyMap<string, ActiveRun>;
    readonly existing: Thread;
    readonly project: Project;
    readonly input: UpdateThreadInput;
  }) {
    const { db, eventBus, git, worktrees, activeRuns, existing, project, input } = deps;
    const pendingRuntime = readThreadActiveRuntime(db, existing.id);
    const activeRuntime = pendingRuntime ?? existing.runtime;
    const nextRuntime = input.runtime ?? existing.runtime;
    const nextSelection = input.modelSelection ?? existing.modelSelection;
    const common = {
      id: existing.id,
      modelSelection: nextSelection,
      runtimeMode: input.runtimeMode ?? existing.runtimeMode,
      interactionMode: input.interactionMode ?? existing.interactionMode,
      now: new Date().toISOString(),
    };

    if (activeRuns.has(existing.id)) {
      const attached =
        nextRuntime === "worktree" && input.worktreePath !== undefined
          ? yield* worktrees
              .resolveAttached(project, input.worktreePath)
              .pipe(Effect.mapError((err) => err.message))
          : null;
      if (nextRuntime === "worktree" && activeRuntime !== "worktree" && attached === null) {
        const repo = yield* git.status(project.path, { github: [], gitlab: [] });
        if (repo.kind !== "repo" || !repo.hasCommits) {
          return yield* Effect.fail(
            `Worktree runtime needs a Git repository with at least one commit at ${project.path}.`,
          );
        }
      }
      const branch =
        attached?.branch ??
        (yield* deferredBranch({
          existing,
          project,
          nextRuntime,
          requestedBranch: input.branch,
          git,
        }));
      const switchesPath =
        attached !== null && canonicalPath(attached.path) !== canonicalPath(existing.cwd);
      const keepsPending = pendingRuntime !== null && input.runtime === undefined;
      const pendingSwitch =
        nextRuntime !== activeRuntime || switchesPath || branch !== existing.branch || keepsPending;
      const latest = readThreadById(db, existing.id) ?? existing;
      const updated = updateThreadRow(db, {
        ...common,
        title: input.title?.trim() || existing.title,
        runtime: nextRuntime,
        activeRuntime: pendingSwitch ? activeRuntime : null,
        branch,
        worktreePath: switchesPath ? attached.path : (existing.worktreePath ?? null),
        cwd: existing.cwd,
        providerSessionId: latest.providerSessionId ?? null,
        compactAtTokens: normalizeCompactAt(input.compactAtTokens, existing.compactAtTokens),
      });
      if (!updated) return yield* Effect.fail(`Thread "${existing.id}" was not found.`);
      eventBus.publishSync({ kind: "thread.upserted", thread: updated });
      return updated;
    }

    const location = yield* resolveThreadLocation({
      existing: { ...existing, runtime: activeRuntime },
      project,
      nextRuntime,
      requestedBranch: input.branch,
      requestedWorktreePath: input.worktreePath,
      startFromOrigin: input.startFromOrigin,
      git,
      worktrees,
    });
    const selectionChanged =
      nextSelection.providerId !== existing.modelSelection.providerId ||
      nextSelection.model !== existing.modelSelection.model;
    const shouldRollover = location.resetSession || selectionChanged;
    const { thread: rolledThread, rolledOver } = maybeRolloverThreadSession({
      db,
      thread: existing,
      shouldRollover,
    });
    const keepsPendingBranch =
      pendingRuntime !== null && input.runtime === undefined && !location.resetSession;
    const updated = updateThreadRow(db, {
      ...common,
      title: input.title?.trim() || rolledThread.title,
      runtime: location.runtime,
      activeRuntime: keepsPendingBranch ? pendingRuntime : null,
      branch: location.branch,
      worktreePath: location.worktreePath,
      cwd: location.cwd,
      providerSessionId:
        rolledOver || shouldRollover ? null : (rolledThread.providerSessionId ?? null),
      compactAtTokens: normalizeCompactAt(input.compactAtTokens, rolledThread.compactAtTokens),
    });
    if (!updated) return yield* Effect.fail(`Thread "${existing.id}" was not found.`);
    eventBus.publishSync({ kind: "thread.upserted", thread: updated });
    return updated;
  },
);

interface PendingLocationDeps {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly git: GitService.GitService["Service"];
  readonly worktrees: WorktreeService.WorktreeService["Service"];
  readonly projects: ProjectService.ProjectService["Service"];
  readonly updateThreadStatus?: (threadId: ThreadId, status: ThreadStatus) => unknown;
}

const checkoutBranch = (
  git: GitService.GitService["Service"],
  cwd: string,
  branch: string,
): Effect.Effect<void, string> =>
  git.inspectRepo(cwd).pipe(
    Effect.flatMap((repo) =>
      !repo.isGitRepo || branch.length === 0 || repo.currentBranch === branch
        ? Effect.void
        : git.checkout(cwd, { branch }).pipe(
            Effect.asVoid,
            Effect.mapError((err) => err.message),
          ),
    ),
  );

const resolvePendingLocation = Effect.fn("threadLocationUpdate.resolvePendingLocation")(function* (
  deps: PendingLocationDeps,
  thread: Thread,
  activeRuntime: ThreadRuntime,
) {
  const { db, eventBus, git, worktrees } = deps;
  yield* checkpointWorkSettled({ cwd: thread.cwd, threadId: thread.id });
  const project = yield* deps.projects
    .get(thread.projectId)
    .pipe(Effect.mapError((err) => err.message));
  const location = yield* resolveThreadLocation({
    existing: { ...thread, runtime: activeRuntime },
    project,
    nextRuntime: thread.runtime,
    requestedBranch: thread.branch,
    requestedWorktreePath:
      thread.runtime === "worktree" &&
      thread.worktreePath !== undefined &&
      NodeFS.existsSync(thread.worktreePath)
        ? thread.worktreePath
        : undefined,
    git,
    worktrees,
  });
  if (!location.resetSession) yield* checkoutBranch(git, location.cwd, location.branch);
  const { thread: rolledThread } = maybeRolloverThreadSession({
    db,
    thread,
    shouldRollover: location.resetSession,
  });
  const updated = updateThreadRow(db, {
    id: thread.id,
    title: rolledThread.title,
    runtime: location.runtime,
    activeRuntime: null,
    branch: location.branch,
    worktreePath: location.worktreePath,
    cwd: location.cwd,
    modelSelection: rolledThread.modelSelection,
    runtimeMode: rolledThread.runtimeMode,
    interactionMode: rolledThread.interactionMode,
    providerSessionId: location.resetSession ? null : (rolledThread.providerSessionId ?? null),
    compactAtTokens: rolledThread.compactAtTokens ?? null,
    now: new Date().toISOString(),
  });
  if (!updated) return yield* Effect.fail(`Thread "${thread.id}" was not found.`);
  eventBus.publishSync({ kind: "thread.upserted", thread: updated });
  return updated;
});

const switchLocks = new WeakMap<Database, Map<ThreadId, Semaphore.Semaphore>>();

const switchLockFor = (db: Database, threadId: ThreadId): Semaphore.Semaphore => {
  const locks = switchLocks.get(db) ?? new Map<ThreadId, Semaphore.Semaphore>();
  switchLocks.set(db, locks);
  const lock = locks.get(threadId) ?? Semaphore.makeUnsafe(1);
  locks.set(threadId, lock);
  return lock;
};

/** Applies a pending switch once, also when several messages try to start on the thread together. */
export const applyPendingThreadLocation = (
  deps: PendingLocationDeps,
  thread: Thread,
): Effect.Effect<Thread, string> =>
  Effect.suspend(() => {
    if (!hasPendingThreadLocation(deps.db, thread.id)) return Effect.succeed(thread);
    return switchLockFor(deps.db, thread.id).withPermit(
      Effect.suspend(() => {
        const latest = readThreadById(deps.db, thread.id) ?? thread;
        const activeRuntime = readThreadActiveRuntime(deps.db, thread.id);
        if (activeRuntime === null) return Effect.succeed(latest);
        return resolvePendingLocation(deps, latest, activeRuntime).pipe(
          Effect.tapError((detail) =>
            Effect.sync(() =>
              deps.updateThreadStatus?.(thread.id, {
                kind: "error",
                message: `Could not switch runtime: ${detail}`,
              }),
            ),
          ),
        );
      }),
    );
  });

const missingWorktreeDetail = (thread: Thread): string | null => {
  if (thread.runtime !== "worktree") return null;
  const path = thread.worktreePath ?? thread.cwd;
  if (NodeFS.existsSync(path)) return null;
  return `This thread's worktree no longer exists at ${path}. Open the location menu below the composer and move the thread to a new worktree or switch it to local.`;
};

const requireWorktreeOnDisk = (thread: Thread): Effect.Effect<Thread, string> => {
  const missing = missingWorktreeDetail(thread);
  return missing === null ? Effect.succeed(thread) : Effect.fail(missing);
};

/** Applies a pending switch, then reads a Bot's live checkout branch so its turn context names it. */
export const prepareThreadForTurn = (
  deps: PendingLocationDeps,
  thread: Thread,
): Effect.Effect<Thread, string> =>
  applyPendingThreadLocation(deps, thread).pipe(
    Effect.flatMap(requireWorktreeOnDisk),
    Effect.flatMap((prepared) =>
      readAgentByPrimaryThreadId(deps.db, prepared.id) === null
        ? warmRepoContext(prepared).pipe(Effect.as(prepared))
        : Effect.all(
            [
              refreshLocalThreadBranch(deps, prepared.id).pipe(
                Effect.mapError((err) => err.message),
              ),
              warmRepoContext(prepared),
            ],
            { concurrency: "unbounded" },
          ).pipe(Effect.map(() => readThreadById(deps.db, prepared.id) ?? prepared)),
    ),
  );
