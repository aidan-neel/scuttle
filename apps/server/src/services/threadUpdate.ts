import type { Database } from "bun:sqlite";
import type {
  ModelSelection,
  Project,
  QueuedTurn,
  Thread,
  ThreadPendingSettings,
  UpdateThreadInput,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import type * as EventBus from "./EventBus.ts";
import type * as GitService from "./GitService.ts";
import { maybeRolloverThreadSession } from "./threadCompaction.ts";
import { resolveThreadLocation } from "./threadRuntime.ts";
import { readThreadById, updateThreadRow } from "./threadStore.ts";
import type { ActiveRun } from "./turnRunner.ts";

const sameSelection = (a: ModelSelection, b: ModelSelection): boolean =>
  a.providerId === b.providerId &&
  a.providerKind === b.providerKind &&
  a.model === b.model &&
  (a.effort ?? null) === (b.effort ?? null);

export const mergePendingSettings = (
  thread: Thread,
  input: UpdateThreadInput,
): ThreadPendingSettings | undefined => {
  const runtime = input.runtime ?? thread.pendingSettings?.runtime;
  const branch = input.branch ?? thread.pendingSettings?.branch;
  const modelSelection = input.modelSelection ?? thread.pendingSettings?.modelSelection;
  const runtimeMode = input.runtimeMode ?? thread.pendingSettings?.runtimeMode;
  const interactionMode = input.interactionMode ?? thread.pendingSettings?.interactionMode;
  const pending: ThreadPendingSettings = {
    ...(runtime !== undefined && runtime !== thread.runtime ? { runtime } : {}),
    ...(branch !== undefined && branch !== thread.branch ? { branch } : {}),
    ...(modelSelection !== undefined && !sameSelection(modelSelection, thread.modelSelection)
      ? { modelSelection }
      : {}),
    ...(runtimeMode !== undefined && runtimeMode !== thread.runtimeMode ? { runtimeMode } : {}),
    ...(interactionMode !== undefined && interactionMode !== thread.interactionMode
      ? { interactionMode }
      : {}),
  };
  return Object.keys(pending).length > 0 ? pending : undefined;
};

export const stripAppliedSettings = (
  next: QueuedTurn,
  applied: ThreadPendingSettings | undefined,
): QueuedTurn => {
  if (applied === undefined) return next;
  const { modelSelection, runtimeMode, interactionMode, ...rest } = next;
  return {
    ...rest,
    ...(modelSelection !== undefined && applied.modelSelection === undefined
      ? { modelSelection }
      : {}),
    ...(runtimeMode !== undefined && applied.runtimeMode === undefined ? { runtimeMode } : {}),
    ...(interactionMode !== undefined && applied.interactionMode === undefined
      ? { interactionMode }
      : {}),
  };
};

export const describePendingApplyFailure = (cause: unknown): string =>
  `Could not apply the settings changed during the last turn: ${cause instanceof Error ? cause.message : String(cause)}`;

const writePendingSettings = (
  db: Database,
  threadId: Thread["id"],
  pending: ThreadPendingSettings | undefined,
): void => {
  db.query("UPDATE threads SET pending_settings_json = ? WHERE id = ?").run(
    pending === undefined ? null : JSON.stringify(pending),
    threadId,
  );
};

const normalizeCompactAtTokens = (
  requested: UpdateThreadInput["compactAtTokens"],
  current: number | undefined,
): number | null => {
  if (requested === undefined) return current ?? null;
  return requested !== null && Number.isFinite(requested) && requested > 0
    ? Math.round(requested)
    : null;
};

const deferWhileRunning = (db: Database, existing: Thread, input: UpdateThreadInput): Thread => {
  db.transaction(() => {
    db.query(
      "UPDATE threads SET title = ?, compact_at_tokens = ?, updated_at = ? WHERE id = ?",
    ).run(
      input.title?.trim() || existing.title,
      normalizeCompactAtTokens(input.compactAtTokens, existing.compactAtTokens),
      new Date().toISOString(),
      existing.id,
    );
    writePendingSettings(db, existing.id, mergePendingSettings(existing, input));
  })();
  return readThreadById(db, existing.id) ?? existing;
};

export const updateThreadState = Effect.fn("threadUpdate.updateThreadState")(function* (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly git: GitService.GitService["Service"];
  readonly activeRuns: ReadonlyMap<string, ActiveRun>;
  readonly existing: Thread;
  readonly project: Project;
  readonly input: UpdateThreadInput;
}) {
  const { db, eventBus, git, activeRuns, existing, project } = deps;
  if (activeRuns.has(existing.id)) {
    const deferred = deferWhileRunning(db, existing, deps.input);
    eventBus.publishSync({ kind: "thread.upserted", thread: deferred });
    return deferred;
  }
  const input: UpdateThreadInput = { ...existing.pendingSettings, ...deps.input };
  const nextRuntime = input.runtime ?? existing.runtime;
  const nextSelection = input.modelSelection ?? existing.modelSelection;
  const selectionChanged =
    nextSelection.providerId !== existing.modelSelection.providerId ||
    nextSelection.model !== existing.modelSelection.model;
  const location = yield* resolveThreadLocation({
    existing,
    project,
    nextRuntime,
    requestedBranch: input.branch,
    git,
  });
  const shouldRollover =
    location.resetSession || selectionChanged || nextRuntime !== existing.runtime;
  const { thread: rolledThread, rolledOver } = maybeRolloverThreadSession({
    db,
    thread: existing,
    shouldRollover,
  });
  const resetSession = rolledOver || shouldRollover;
  updateThreadRow(db, {
    id: existing.id,
    title: input.title?.trim() || rolledThread.title,
    runtime: location.runtime,
    branch: location.branch,
    worktreePath: location.worktreePath,
    cwd: location.cwd,
    modelSelection: nextSelection,
    runtimeMode: input.runtimeMode ?? rolledThread.runtimeMode,
    interactionMode: input.interactionMode ?? rolledThread.interactionMode,
    providerSessionId: resetSession ? null : (rolledThread.providerSessionId ?? null),
    compactAtTokens: normalizeCompactAtTokens(input.compactAtTokens, rolledThread.compactAtTokens),
    now: new Date().toISOString(),
  });
  if (existing.pendingSettings !== undefined) writePendingSettings(db, existing.id, undefined);
  const updated = readThreadById(db, existing.id);
  if (!updated) return yield* Effect.fail(`Thread "${existing.id}" was not found.`);
  eventBus.publishSync({ kind: "thread.upserted", thread: updated });
  return updated;
});
