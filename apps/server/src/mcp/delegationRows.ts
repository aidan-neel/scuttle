import type { Database } from "bun:sqlite";
import * as Ids from "@scuttle/shared/ids";
import { readIssueById } from "../services/agent/agentIssueStore.ts";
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

export interface ThreadIdentity {
  readonly delegationId?: string;
  readonly delegationStatus?: string;
  readonly delegationTitle?: string;
  readonly delegationKey?: string;
  readonly issueKey?: string;
  readonly agentId: string | null;
  readonly threadRole: "agent-primary" | "worker" | "thread";
}

const placeholders = (count: number): string => Array.from({ length: count }, () => "?").join(", ");

export const applyTaskIdentity = <T extends { readonly id: string; readonly title: string }>(
  thread: T,
  identity: ThreadIdentity,
): T & { readonly key?: string; readonly issueKey?: string } => {
  if (identity.delegationTitle === undefined) return thread;
  return {
    ...thread,
    title: identity.delegationTitle,
    ...(identity.delegationKey ? { key: identity.delegationKey } : {}),
    ...(identity.issueKey ? { issueKey: identity.issueKey } : {}),
  };
};

/**
 * Reads delegation identity, linked issue keys, and agent ownership for every thread in one pass,
 * so a thread list costs a fixed handful of queries instead of one per thread.
 */
export const listThreadIdentities = (
  db: Database,
  threadIds: ReadonlyArray<string>,
): ReadonlyMap<string, ThreadIdentity> => {
  const ids = [...new Set(threadIds)];
  const identities = new Map<string, ThreadIdentity>();
  if (ids.length === 0) return identities;

  const placeholdersForIds = placeholders(ids.length);
  const delegations = db
    .query<DelRow, string[]>(
      `${DEL_SQL} WHERE child_thread_id IN (${placeholdersForIds}) ORDER BY created_at DESC`,
    )
    .all(...ids);
  const latestByChild = new Map<string, DelRow>();
  for (const delegation of delegations) {
    if (!latestByChild.has(delegation.child_thread_id)) {
      latestByChild.set(delegation.child_thread_id, delegation);
    }
  }

  const issueKeys = new Map<string, string>();
  const issueIds = [...new Set(delegations.flatMap((del) => (del.issue_id ? [del.issue_id] : [])))];
  if (issueIds.length > 0) {
    const rows = db
      .query<{ readonly id: string; readonly agent_id: string; readonly key: string }, string[]>(
        `SELECT id, agent_id, key FROM agent_issues WHERE id IN (${placeholders(issueIds.length)})`,
      )
      .all(...issueIds);
    for (const row of rows) issueKeys.set(`${row.agent_id}:${row.id}`, row.key);
  }

  const primaryAgents = new Map<string, string>();
  const primaryRows = db
    .query<{ readonly id: string; readonly primary_thread_id: string }, string[]>(
      `SELECT id, primary_thread_id FROM agents WHERE primary_thread_id IN (${placeholdersForIds})`,
    )
    .all(...ids);
  for (const row of primaryRows) primaryAgents.set(row.primary_thread_id, row.id);

  for (const threadId of ids) {
    const delegation = latestByChild.get(threadId);
    const primaryAgentId = primaryAgents.get(threadId);
    const agentId = primaryAgentId ?? delegation?.agent_id ?? null;
    const issueKey =
      delegation === undefined
        ? undefined
        : issueKeys.get(`${delegation.agent_id ?? ""}:${delegation.issue_id ?? ""}`);
    identities.set(threadId, {
      ...(delegation === undefined
        ? {}
        : {
            delegationId: delegation.id,
            delegationStatus: delegation.status,
            delegationTitle: delegation.title,
            ...(delegation.key ? { delegationKey: delegation.key } : {}),
          }),
      ...(issueKey ? { issueKey } : {}),
      agentId,
      threadRole: primaryAgentId ? "agent-primary" : delegation ? "worker" : "thread",
    });
  }
  return identities;
};

export const withTaskIdentity = <T extends { readonly id: string; readonly title: string }>(
  db: Database,
  thread: T,
): T & { readonly key?: string; readonly issueKey?: string } => {
  const identity = listThreadIdentities(db, [thread.id]).get(thread.id);
  return identity === undefined ? thread : applyTaskIdentity(thread, identity);
};

export const describeThreadOwner = (db: Database, threadId: string) => {
  const identity = listThreadIdentities(db, [threadId]).get(threadId);
  return identity === undefined
    ? { agentId: null, threadRole: "thread" as const }
    : describeOwner(identity);
};

export const describeOwner = (identity: ThreadIdentity) => {
  switch (identity.threadRole) {
    case "agent-primary":
      return { agentId: identity.agentId, threadRole: "agent-primary" as const };
    case "worker":
      return {
        agentId: identity.agentId,
        threadRole: "worker" as const,
        delegationId: identity.delegationId,
        delegationStatus: identity.delegationStatus,
      };
    default:
      return { agentId: identity.agentId, threadRole: "thread" as const };
  }
};

export const threadLocation = (db: Database, threadId: string) => {
  const thread = readThreadById(db, Ids.ThreadId.make(threadId));
  return thread?.worktreePath !== undefined
    ? { worktreePath: thread.worktreePath, branch: thread.branch }
    : thread
      ? { branch: thread.branch }
      : {};
};
