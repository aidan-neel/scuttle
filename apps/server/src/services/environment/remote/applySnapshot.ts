import type { Database } from "bun:sqlite";
import {
  type AgentDelegation,
  type AgentDelegationQuestion,
  isActiveDelegationStatus,
  type RemoteSyncState,
  type RemoteWorkerSnapshot,
} from "@scuttle/contracts";
import { AgentDelegationQuestionId } from "@scuttle/shared/ids";
import { omitUndefined } from "@scuttle/shared/object";
import {
  insertThreadQuestion,
  listQuestionsByDelegationId,
  readDelegationByDelegationId,
  updateThreadQuestionRow,
} from "../../agent/agentWorkStore.ts";
import { readThreadById } from "../../threadStore.ts";
import { readRemoteMirror } from "./remoteMirror.ts";

const mirrorQuestions = (
  db: Database,
  local: AgentDelegation,
  questions: RemoteWorkerSnapshot["questions"],
  now: string,
) => {
  const previous = new Map(listQuestionsByDelegationId(db, local.id).map((q) => [q.id, q]));
  const changed: AgentDelegationQuestion[] = [];

  for (const { parentTurnId: _turn, agentId: _agent, ...question } of questions) {
    const id = AgentDelegationQuestionId.make(`${local.id}/${question.id}`);
    const existing = previous.get(id);
    previous.delete(id);
    if (existing?.status === question.status || (existing && existing.status !== "pending"))
      continue;

    const mirrored = {
      ...question,
      id,
      delegationId: local.id,
      childThreadId: local.childThreadId,
      parentThreadId: local.parentThreadId,
      ...omitUndefined({ agentId: local.agentId, parentTurnId: existing?.parentTurnId }),
    };
    if (existing) updateThreadQuestionRow(db, mirrored);
    else insertThreadQuestion(db, mirrored);
    changed.push(mirrored);
  }

  for (const q of previous.values()) {
    if (q.status !== "pending") continue;
    const canceled = {
      ...q,
      status: "canceled" as const,
      answeredAt: now,
      error: "The remote question closed.",
    };
    updateThreadQuestionRow(db, canceled);
    changed.push(canceled);
  }

  return changed;
};

export const markRemoteStale = (
  db: Database,
  id: string,
  failure: Pick<Extract<RemoteSyncState, { kind: "stale" }>, "reason" | "message">,
) => {
  db.query(`UPDATE remote_delegation_mirror SET sync_json =
    json_object('kind','stale','at',last_synced_at,'reason',?,'message',?)
    WHERE delegation_id = ?`).run(failure.reason, failure.message, id);

  return readDelegationByDelegationId(db, id);
};

export const applySnapshot = (
  db: Database,
  id: string,
  worker: RemoteWorkerSnapshot | null,
  generation: number,
  currentGeneration: number,
  cancelSummary?: string,
) =>
  db.transaction(() => {
    const local = readDelegationByDelegationId(db, id);
    if (generation !== currentGeneration || !local?.remote || local.status === "canceled")
      return null;
    if (
      worker &&
      (worker.delegation.id !== local.remote.delegationId ||
        worker.thread.id !== local.remote.threadId)
    )
      return null;

    const now = new Date().toISOString();
    const approvalsBefore = readRemoteMirror(db, id)?.approvals ?? [];
    const remote = worker?.delegation;
    const status = remote?.status ?? "canceled";
    const terminal = !isActiveDelegationStatus(status);
    const wasActive = isActiveDelegationStatus(local.status);
    if (!wasActive && !terminal) return null;

    const thread = worker?.thread;
    if (thread) {
      db.query(`UPDATE threads SET status_json = ?, title = ?, branch = ?, worktree_path = ?,
      cwd = ?, last_usage_json = ?, updated_at = ?, settled_at = ? WHERE id = ?`).run(
        JSON.stringify(thread.status),
        thread.title,
        thread.branch,
        thread.worktreePath ?? null,
        thread.cwd,
        JSON.stringify(thread.lastUsage) ?? null,
        thread.updatedAt,
        thread.settledAt ?? null,
        local.childThreadId,
      );
    } else {
      db.query(`UPDATE threads SET status_json = '{"kind":"idle"}', updated_at = ?, settled_at = ?
      WHERE id = ?`).run(now, now, local.childThreadId);
    }

    db.query(`UPDATE agent_delegations SET status = ?, result_summary = ?, pr_url = ?,
    bounce_count = ?, completed_at = ?, model_selection_json = COALESCE(?, model_selection_json),
    model_fallback_json = COALESCE(?, model_fallback_json) WHERE id = ?`).run(
      status,
      remote
        ? (remote.resultSummary ?? null)
        : (cancelSummary ?? "The remote delegation no longer exists on the linked environment."),
      remote?.prUrl ?? null,
      remote?.bounceCount ?? local.bounceCount,
      terminal ? (local.completedAt ?? now) : null,
      JSON.stringify(remote?.modelSelection) ?? null,
      JSON.stringify(remote?.modelFallback) ?? null,
      id,
    );
    if (cancelSummary !== undefined) {
      db.query(
        "UPDATE remote_delegation_mirror SET approvals_json = '[]' WHERE delegation_id = ?",
      ).run(id);
    } else {
      db.query(`UPDATE remote_delegation_mirror SET sync_json = ?, approvals_json = ?,
    thread_json = COALESCE(?, thread_json), last_synced_at = ? WHERE delegation_id = ?`).run(
        JSON.stringify({ kind: "live", at: now }),
        JSON.stringify(worker?.approvals ?? []),
        JSON.stringify(thread) ?? null,
        now,
        id,
      );
    }
    const seen = new Set(approvalsBefore.map(({ id: approvalId }) => approvalId));
    const approvals = readRemoteMirror(db, id)?.approvals ?? [];
    const changedQuestions = mirrorQuestions(db, local, worker?.questions ?? [], now);

    return {
      becameTerminal: terminal && wasActive,
      changedQuestions,
      newApprovals: approvals.filter((approval) => !seen.has(approval.id)),
      approvalsClosed: seen.size > 0 && approvals.length === 0,
      newPendingQuestions: changedQuestions.filter(
        (q) => q.status === "pending" && status === "waiting_parent",
      ),
      updatedDelegation: readDelegationByDelegationId(db, id)!,
      updatedThread: readThreadById(db, local.childThreadId)!,
    };
  })();

export type SnapshotChange = NonNullable<ReturnType<typeof applySnapshot>>;
