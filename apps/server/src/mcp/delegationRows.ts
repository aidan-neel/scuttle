import type { Database } from "bun:sqlite";
import * as Ids from "@scuttle/shared/ids";
import { readIssueById } from "../services/agent/agentIssueStore.ts";
import { readAgentByPrimaryThreadId } from "../services/agent/agentStore.ts";
import { readAgentIdForThread } from "../services/agent/agentWorkStore.ts";
import { readThreadById } from "../services/threadStore.ts";
import type { DelegatedWorktree } from "./worktreeMcpTools.ts";

type DelRow = {
  id: string;
  agent_id: string | null;
  child_thread_id: string;
  key: string | null;
  title: string;
  status: string;
  model_selection_json: string;
  result_summary: string | null;
  issue_id: string | null;
};
const DEL_SQL =
  "SELECT id, agent_id, child_thread_id, key, title, status, model_selection_json, result_summary, issue_id FROM agent_delegations";

export const findDel = (db: Database, delId?: string, childId?: string) =>
  delId
    ? db.query<DelRow, [string]>(`${DEL_SQL} WHERE id = ? LIMIT 1`).get(delId)
    : childId
      ? db
          .query<DelRow, [string]>(
            `${DEL_SQL} WHERE child_thread_id = ? ORDER BY created_at DESC LIMIT 1`,
          )
          .get(childId)
      : null;

export const linkedIssueRef = (db: Database, agentId?: string | null, issueId?: string | null) => {
  const issue = agentId && issueId ? readIssueById(db, agentId, issueId) : null;
  if (!issue) return undefined;
  const { assignee } = issue;
  return {
    key: issue.key,
    state: issue.state,
    assignee:
      assignee.kind !== "agent"
        ? assignee.kind
        : assignee.agentId === agentId
          ? ("self" as const)
          : ("agent" as const),
    link: issue.link ?? issue.key,
  };
};

export const listDelegatedWorktrees = (db: Database, parentThreadId: string) =>
  db
    .query<DelegatedWorktree, [string]>(
      `SELECT d.id AS delegationId, d.key, d.title, d.status, t.worktree_path AS worktreePath, t.branch
       FROM agent_delegations d JOIN threads t ON t.id = d.child_thread_id
       WHERE d.parent_thread_id = ? AND t.worktree_path IS NOT NULL
       ORDER BY d.created_at DESC, d.rowid DESC LIMIT 10`,
    )
    .all(parentThreadId);

export const withTaskIdentity = <T extends { readonly id: string; readonly title: string }>(
  db: Database,
  thread: T,
): T & { readonly key?: string } => {
  const del = findDel(db, undefined, thread.id);
  if (!del) return thread;
  const issue = linkedIssueRef(db, del.agent_id, del.issue_id);
  return {
    ...thread,
    title: del.title,
    ...(del.key ? { key: del.key } : {}),
    ...(issue ? { issueKey: issue.key } : {}),
  };
};

export const describeThreadOwner = (db: Database, threadId: string) => {
  const agentId = readAgentIdForThread(db, threadId);
  if (readAgentByPrimaryThreadId(db, threadId)) {
    return { agentId, threadRole: "agent-primary" as const };
  }
  const del = findDel(db, undefined, threadId);
  return del
    ? {
        agentId,
        threadRole: "worker" as const,
        delegationId: del.id,
        delegationStatus: del.status,
      }
    : { agentId, threadRole: "thread" as const };
};

export const threadLocation = (db: Database, threadId: string) => {
  const thread = readThreadById(db, Ids.ThreadId.make(threadId));
  return thread?.worktreePath !== undefined
    ? { worktreePath: thread.worktreePath, branch: thread.branch }
    : thread
      ? { branch: thread.branch }
      : {};
};
