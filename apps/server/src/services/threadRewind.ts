import type { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type {
  Agent,
  RewindPreflight,
  RewindThreadInput,
  RewindThreadResult,
  Thread,
  ThreadAttachment,
  ThreadCheckpoint,
  ThreadTurn,
  WorkingTreeDiff,
} from "@scuttle/contracts";
import { ThreadId, type TurnId } from "@scuttle/shared/ids";
import { isThreadBusy } from "@scuttle/shared/threadBusy";
import * as Effect from "effect/Effect";
import { resetAgentSummaryToTurns } from "./agent/agentReplySummary.ts";
import { listThreadAttachmentIds } from "./attachmentReferences.ts";
import { pruneAttachments } from "./AttachmentService.ts";
import type * as CheckpointService from "./CheckpointService.ts";
import type * as EventBus from "./EventBus.ts";
import { restingStatus } from "./openQuestions.ts";
import type * as ProjectService from "./ProjectService.ts";
import { parseThreadAttachments } from "./rowDecoders.ts";
import { listCheckpointsByThread, readCheckpointByOrdinal } from "./threadCheckpointStore.ts";
import { ThreadServiceError } from "./threadServiceTypes.ts";
import { listAllThreads, readThreadById, readTurnsForThread } from "./threadStore.ts";
import type { ActiveRun, PendingApprovalResolver } from "./turnRunner.ts";
import * as VisualizationStore from "./VisualizationStore.ts";
import type * as WorktreeService from "./WorktreeService.ts";

const findConflictingLocalCwdThread = (
  db: Database,
  thread: Thread,
  activeRuns: ReadonlyMap<string, unknown>,
): Thread | null => {
  const targetCwd = NodePath.resolve(thread.cwd);
  for (const other of listAllThreads(db)) {
    if (other.id === thread.id || other.settledAt !== undefined) continue;
    if (NodePath.resolve(other.cwd) !== targetCwd) continue;
    if (activeRuns.has(other.id) || isThreadBusy(other.status)) return other;
    const hasTurns =
      db
        .query<{ readonly id: string }, [string]>(
          "SELECT id FROM turns WHERE thread_id = ? LIMIT 1",
        )
        .get(other.id) !== null;
    if (hasTurns) return other;
    const isAgentPrimary =
      db
        .query<{ readonly id: string }, [string]>(
          "SELECT id FROM agents WHERE primary_thread_id = ? LIMIT 1",
        )
        .get(other.id) !== null;
    if (!isAgentPrimary) return other;
  }
  return null;
};

const findRestoreFilesConflict = (
  db: Database,
  thread: Thread,
  activeRuns: ReadonlyMap<string, unknown>,
): Thread | null =>
  thread.runtime === "local" ? findConflictingLocalCwdThread(db, thread, activeRuns) : null;

type CheckpointApi = CheckpointService.CheckpointService["Service"];

const UNKNOWN_WORKING_TREE = { workingTreeDiff: null, hasUncheckpointedEdits: false } as const;

const toDiffStats = (diff: WorkingTreeDiff): WorkingTreeDiff => ({
  filesChanged: diff.filesChanged,
  insertions: diff.insertions,
  deletions: diff.deletions,
});

const sameDiffStats = (a: WorkingTreeDiff, b: WorkingTreeDiff) =>
  a.filesChanged === b.filesChanged && a.insertions === b.insertions && a.deletions === b.deletions;

// Each checkpoint stores only its own turn's edits, so a gap between that and the full diff from
// the previous checkpoint means someone else changed files between the two turns.
const findUncheckpointedEdits = Effect.fn("threadRewind.findUncheckpointedEdits")(function* (
  diff: (
    fromRef: string,
    toRef: string,
  ) => Effect.Effect<WorkingTreeDiff, CheckpointService.CheckpointError>,
  checkpoints: ReadonlyArray<ThreadCheckpoint>,
  target: ThreadCheckpoint,
  liveCommitOid: string,
) {
  const latest = checkpoints.at(-1) ?? target;
  if ((yield* diff(latest.ref, liveCommitOid)).filesChanged > 0) return true;
  for (const [index, checkpoint] of checkpoints.entries()) {
    const previous = checkpoints[index - 1];
    if (previous === undefined || checkpoint.ordinal <= target.ordinal) continue;
    if (!sameDiffStats(yield* diff(previous.ref, checkpoint.ref), checkpoint)) return true;
  }

  return false;
});

const readWorkingTreeChanges = Effect.fn("threadRewind.readWorkingTreeChanges")(function* (
  checkpointService: CheckpointApi,
  cwd: string,
  checkpoints: ReadonlyArray<ThreadCheckpoint>,
  target: ThreadCheckpoint,
) {
  const snapshot = yield* checkpointService.captureSnapshot({ cwd });
  if (snapshot === null) return UNKNOWN_WORKING_TREE;
  const diff = (fromRef: string, toRef: string) =>
    checkpointService.diffCheckpointSummary({ cwd, fromRef, toRef }).pipe(Effect.map(toDiffStats));

  return {
    workingTreeDiff: yield* diff(target.ref, snapshot.commitOid),
    hasUncheckpointedEdits: yield* findUncheckpointedEdits(
      diff,
      checkpoints,
      target,
      snapshot.commitOid,
    ),
  };
});

export const readRewindPreflight = Effect.fn("threadRewind.readRewindPreflight")(function* (deps: {
  readonly db: Database;
  readonly checkpointService: CheckpointApi;
  readonly activeRuns: ReadonlyMap<string, unknown>;
  readonly thread: Thread;
  readonly checkpointOrdinal: number | undefined;
}) {
  const { db, thread, checkpointOrdinal } = deps;
  const conflict = findRestoreFilesConflict(db, thread, deps.activeRuns);
  const checkoutSharedWith = conflict === null ? null : { id: conflict.id, title: conflict.title };
  if (checkpointOrdinal === undefined) {
    return { checkoutSharedWith, ...UNKNOWN_WORKING_TREE } satisfies RewindPreflight;
  }

  const target = readCheckpointByOrdinal(db, thread.id, checkpointOrdinal);
  if (target === null) {
    return yield* new ThreadServiceError({
      detail: `Checkpoint ordinal ${checkpointOrdinal} was not found for thread "${thread.id}".`,
    });
  }
  const workingTree = yield* readWorkingTreeChanges(
    deps.checkpointService,
    thread.cwd,
    listCheckpointsByThread(db, thread.id),
    target,
  ).pipe(
    Effect.catch((error) =>
      Effect.as(
        Effect.logWarning(`Rewind preflight could not compare the working tree: ${error.message}`),
        UNKNOWN_WORKING_TREE,
      ),
    ),
  );

  return { checkoutSharedWith, ...workingTree } satisfies RewindPreflight;
});

const deleteGitCheckpointRefs = async (cwd: string, refs: ReadonlyArray<string>): Promise<void> => {
  for (const ref of refs) {
    try {
      const proc = Bun.spawn(["git", "update-ref", "-d", ref], {
        cwd,
        stdout: "ignore",
        stderr: "ignore",
        windowsHide: true,
      });
      await proc.exited;
    } catch {
      // Best-effort git ref cleanup after rewind.
    }
  }
};

const executeRewindDbState = (input: {
  readonly db: Database;
  readonly thread: Thread;
  readonly checkpoint: ThreadCheckpoint;
}): {
  readonly thread: Thread;
  readonly turns: ReadonlyArray<ThreadTurn>;
  readonly checkpoints: ReadonlyArray<ThreadCheckpoint>;
  readonly deletedRefs: ReadonlyArray<string>;
  readonly restoredPrompt: string;
  readonly restoredAttachments: ReadonlyArray<ThreadAttachment>;
  readonly imageIdsBefore: ReadonlyArray<string>;
  readonly agent: Agent | null;
} => {
  const { db, thread, checkpoint } = input;
  const now = new Date().toISOString();
  return db.transaction(() => {
    const turnRows = db
      .query<
        {
          readonly id: string;
          readonly seq: number;
          readonly user_message: string;
          readonly attachments_json: string | null;
        },
        [string]
      >(
        "SELECT id, seq, user_message, attachments_json FROM turns WHERE thread_id = ? ORDER BY seq ASC",
      )
      .all(thread.id);
    const byId = checkpoint.turnId ? turnRows.find((r) => r.id === checkpoint.turnId) : undefined;
    const cutoffSeq =
      checkpoint.ordinal === 0
        ? 0
        : (byId?.seq ?? turnRows[checkpoint.ordinal - 1]?.seq ?? turnRows.length);
    const turnsAfter = turnRows.filter((r) => r.seq > cutoffSeq);
    const restored = turnsAfter[0];
    const restoredAttachments = parseThreadAttachments(restored?.attachments_json).filter(
      (attachment) => attachment.kind === "image" && attachment.id !== undefined,
    );
    const imageIdsBefore = turnsAfter.length > 0 ? listThreadAttachmentIds(db, [thread.id]) : [];
    for (const row of turnsAfter) {
      db.query("DELETE FROM activities WHERE turn_id = ?").run(row.id);
      db.query("DELETE FROM approvals WHERE turn_id = ?").run(row.id);
    }
    VisualizationStore.deleteAfterTurn(db, thread.id, cutoffSeq, checkpoint.createdAt);
    db.query("DELETE FROM turns WHERE thread_id = ? AND seq > ?").run(thread.id, cutoffSeq);
    const deletedRefs = db
      .query<{ readonly ref: string }, [string, number]>(
        "SELECT ref FROM thread_checkpoints WHERE thread_id = ? AND ordinal > ?",
      )
      .all(thread.id, checkpoint.ordinal)
      .map((r) => r.ref);
    db.query("DELETE FROM thread_checkpoints WHERE thread_id = ? AND ordinal > ?").run(
      thread.id,
      checkpoint.ordinal,
    );
    const status = restingStatus(db, thread.id);
    const summaryClause = cutoffSeq === 0 ? ", active_summary = NULL" : "";
    db.query(
      `UPDATE threads SET provider_session_id = NULL, last_context_hash = NULL, last_usage_json = NULL,
       status_json = ?, updated_at = ?${summaryClause} WHERE id = ?`,
    ).run(JSON.stringify(status), now, thread.id);
    const updatedThread = readThreadById(db, thread.id) ?? {
      ...thread,
      status,
      updatedAt: now,
    };
    const turns = readTurnsForThread(db, updatedThread);
    const agent =
      turnsAfter.length > 0 ? resetAgentSummaryToTurns(db, thread.id, turns, now) : null;

    return {
      thread: updatedThread,
      turns,
      checkpoints: listCheckpointsByThread(db, thread.id),
      deletedRefs,
      restoredPrompt: restored?.user_message ?? "",
      restoredAttachments,
      imageIdsBefore,
      agent,
    };
  })();
};

export const runThreadRewind = Effect.fn("threadRewind.runThreadRewind")(function* (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly checkpointService: CheckpointService.CheckpointService["Service"];
  readonly activeRuns: ReadonlyMap<string, unknown>;
  readonly thread: Thread;
  readonly input: RewindThreadInput;
}) {
  const { db, eventBus, checkpointService, activeRuns, thread, input } = deps;
  if (activeRuns.has(thread.id) || thread.status.kind === "running") {
    return yield* Effect.fail("Stop the running turn before rewinding this thread.");
  }
  if (input.restoreFiles && thread.environment !== undefined) {
    return yield* Effect.fail(
      `This thread's files live on ${thread.environment.name}. Rewind without restoring files, or move the thread back to This machine first.`,
    );
  }
  const checkpoint = readCheckpointByOrdinal(db, thread.id, input.checkpointOrdinal);
  if (!checkpoint) {
    return yield* Effect.fail(
      `Checkpoint ordinal ${input.checkpointOrdinal} was not found for thread "${thread.id}".`,
    );
  }
  if (input.restoreFiles) {
    const conflict = findRestoreFilesConflict(db, thread, activeRuns);
    if (conflict) {
      return yield* Effect.fail(
        `Cannot restore files on local thread because "${conflict.title}" shares "${thread.cwd}". Settle it or use worktree runtime isolation.`,
      );
    }
  }
  let filesRestored = false;
  if (input.restoreFiles) {
    yield* checkpointService
      .restoreCheckpoint({ cwd: thread.cwd, ref: checkpoint.ref })
      .pipe(Effect.mapError((err) => err.message));
    filesRestored = true;
  }
  const rewound = executeRewindDbState({ db, thread, checkpoint });
  if (thread.environment === undefined) {
    yield* Effect.promise(() => deleteGitCheckpointRefs(thread.cwd, rewound.deletedRefs));
  }
  eventBus.publishSync({
    kind: "thread.rewound",
    threadId: thread.id,
    checkpointOrdinal: input.checkpointOrdinal,
  });
  eventBus.publishSync({ kind: "thread.upserted", thread: rewound.thread });
  if (rewound.agent) eventBus.publishSync({ kind: "agent.upserted", agent: rewound.agent });
  const restoredIds = new Set(rewound.restoredAttachments.map(({ id }) => id));
  yield* pruneAttachments(
    db,
    rewound.imageIdsBefore.filter((id) => !restoredIds.has(id)),
  );
  return {
    thread: rewound.thread,
    turns: rewound.turns,
    checkpoints: rewound.checkpoints,
    restoredPrompt: rewound.restoredPrompt,
    restoredAttachments: rewound.restoredAttachments,
    filesRestored,
  } satisfies RewindThreadResult;
});

/** Lists descendant worker threads bottom-up so deleting a parent removes its workers first. */
export const listDescendantWorkerThreadIds = (
  db: Database,
  rootThreadId: ThreadId,
): ReadonlyArray<ThreadId> => {
  const seen = new Set<string>([rootThreadId]);
  const order: ThreadId[] = [];
  const query = db.query<{ readonly child_thread_id: string }, [string]>(
    "SELECT child_thread_id FROM agent_delegations WHERE parent_thread_id = ?",
  );
  const visit = (parentId: string) => {
    for (const row of query.all(parentId)) {
      if (seen.has(row.child_thread_id)) continue;
      seen.add(row.child_thread_id);
      visit(row.child_thread_id);
      order.push(ThreadId.make(row.child_thread_id));
    }
  };
  visit(rootThreadId);
  return order;
};

export const removeThreadResources = Effect.fn("threadRewind.removeThreadResources")(
  function* (deps: {
    readonly db: Database;
    readonly eventBus: EventBus.EventBus["Service"];
    readonly worktrees: WorktreeService.WorktreeService["Service"];
    readonly projects: ProjectService.ProjectService["Service"];
    readonly checkpointService: CheckpointService.CheckpointService["Service"];
    readonly existing: Thread;
    readonly threadId: ThreadId;
    readonly discardWorktreeChanges: boolean;
    readonly notifyParent?: boolean;
  }) {
    const project = yield* deps.projects.get(deps.existing.projectId).pipe(Effect.option);
    const projectPath = project._tag === "Some" ? project.value.path : undefined;
    // Git needs a directory to run in, so the refs go before the worktree is released.
    yield* deps.checkpointService
      .deleteThreadCheckpoints({
        cwd: NodeFS.existsSync(deps.existing.cwd)
          ? deps.existing.cwd
          : (projectPath ?? deps.existing.cwd),
        threadId: deps.threadId,
      })
      .pipe(Effect.ignore);
    if (deps.existing.worktreePath && projectPath !== undefined) {
      yield* deps.worktrees.release(projectPath, deps.existing.worktreePath, deps.threadId, {
        discardChanges: deps.discardWorktreeChanges,
      });
    }
    const parentRow =
      deps.notifyParent === false
        ? null
        : deps.db
            .query<{ readonly parent_thread_id: string }, [string]>(
              "SELECT parent_thread_id FROM agent_delegations WHERE child_thread_id = ? ORDER BY created_at DESC LIMIT 1",
            )
            .get(deps.threadId);
    const parentThreadId =
      parentRow !== null ? ThreadId.make(parentRow.parent_thread_id) : undefined;
    const imageIds = listThreadAttachmentIds(deps.db, [deps.threadId]);
    deps.db.query("DELETE FROM threads WHERE id = ?").run(deps.threadId);
    deps.eventBus.publishSync({
      kind: "thread.deleted",
      threadId: deps.threadId,
      ...(parentThreadId !== undefined ? { parentThreadId } : {}),
    });
    yield* pruneAttachments(deps.db, imageIds);
  },
);

export const removeThreadTree = Effect.fn("threadRewind.removeThreadTree")(function* (deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly worktrees: WorktreeService.WorktreeService["Service"];
  readonly projects: ProjectService.ProjectService["Service"];
  readonly checkpointService: CheckpointService.CheckpointService["Service"];
  readonly deletingThreads: Set<string>;
  readonly interrupt: (threadId: ThreadId) => Effect.Effect<void>;
  readonly existing: Thread;
  readonly threadId: ThreadId;
  readonly discardWorktreeChanges: boolean;
}) {
  const descendants = listDescendantWorkerThreadIds(deps.db, deps.threadId);
  const allIds = [...descendants, deps.threadId];
  for (const id of allIds) deps.deletingThreads.add(id);
  try {
    for (const childId of descendants) {
      const child = readThreadById(deps.db, childId);
      if (child === null) continue;
      yield* deps.interrupt(childId);
      yield* removeThreadResources({
        db: deps.db,
        eventBus: deps.eventBus,
        worktrees: deps.worktrees,
        projects: deps.projects,
        checkpointService: deps.checkpointService,
        existing: child,
        threadId: childId,
        discardWorktreeChanges: deps.discardWorktreeChanges,
        notifyParent: false,
      });
    }
    yield* deps.interrupt(deps.threadId);
    yield* removeThreadResources({
      db: deps.db,
      eventBus: deps.eventBus,
      worktrees: deps.worktrees,
      projects: deps.projects,
      checkpointService: deps.checkpointService,
      existing: deps.existing,
      threadId: deps.threadId,
      discardWorktreeChanges: deps.discardWorktreeChanges,
      notifyParent: true,
    });
  } finally {
    for (const id of allIds) deps.deletingThreads.delete(id);
  }
});

export const interruptThreadRun = (
  activeRuns: ReadonlyMap<string, ActiveRun>,
  pendingApprovals: Map<string, PendingApprovalResolver>,
  threadId: ThreadId,
  expectedTurnId?: TurnId,
): void => {
  const active = activeRuns.get(threadId);
  if (expectedTurnId !== undefined && active?.turnId !== expectedTurnId) return;
  if (active) active.controller.abort();
  for (const [approvalId, pending] of pendingApprovals.entries()) {
    if (
      pending.threadId === threadId &&
      (expectedTurnId === undefined || pending.turnId === expectedTurnId)
    ) {
      pending.resolve({ optionId: "decline", dismissed: true });
      pendingApprovals.delete(approvalId);
    }
  }
};

export const settleThreadRow = (
  db: Database,
  eventBus: EventBus.EventBus["Service"],
  threadId: ThreadId,
  settled: boolean,
): Thread => {
  const now = new Date().toISOString();
  db.query("UPDATE threads SET settled_at = ?, updated_at = ? WHERE id = ?").run(
    settled ? now : null,
    now,
    threadId,
  );
  const updated = readThreadById(db, threadId);
  if (!updated) throw new Error(`Thread "${threadId}" was not found.`);
  eventBus.publishSync({ kind: "thread.upserted", thread: updated });
  return updated;
};

export const renameThreadTitle = Effect.fn("threadRewind.renameThreadTitle")(function* (
  db: Database,
  eventBus: EventBus.EventBus["Service"],
  threadId: ThreadId,
  title: string,
) {
  db.query("UPDATE threads SET title = ? WHERE id = ?").run(title, threadId);
  const updated = readThreadById(db, threadId);
  if (!updated)
    return yield* new ThreadServiceError({ detail: `Thread "${threadId}" was not found.` });
  eventBus.publishSync({ kind: "thread.upserted", thread: updated });
  return updated;
});
