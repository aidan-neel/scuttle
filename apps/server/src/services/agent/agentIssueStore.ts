import { omitUndefined } from "@scuttle/shared/object";
import type { Database } from "bun:sqlite";
import {
  type AgentIssue,
  type AgentIssueActivity,
  type AgentIssueActivityKind,
  type AgentIssueAssignee,
  type AgentIssuePriority,
  type AgentIssueState,
  type IssueActorKind,
  UploadedAttachment,
} from "@scuttle/contracts";
import { AgentId, AgentIssueActivityId, AgentIssueId, ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { lookupEnum, parseStringArray, safeJsonParse } from "../rowDecoders.ts";
import {
  GITHUB_LINK_COLUMNS,
  GITHUB_LINK_JOIN,
  type GithubLinkColumns,
  githubLinkFromRow,
} from "./agentIssueGithub.ts";
import { formatIssueLink } from "./agentLinks.ts";

interface IssueRow extends GithubLinkColumns {
  readonly id: string;
  readonly agent_id: string;
  readonly key: string;
  readonly title: string;
  readonly description: string;
  readonly state: string;
  readonly priority: string;
  readonly assignee_kind: string;
  readonly assignee_agent_id: string | null;
  readonly created_by: string;
  readonly labels_json: string;
  readonly due_date: string | null;
  readonly attachments_json: string | null;
  readonly related_issue_id: string | null;
  readonly external_url: string | null;
  readonly assigned_thread_id: string | null;
  readonly pr_number: number | null;
  readonly pr_url: string | null;
  readonly comment_count: number;
  readonly created_at: string;
  readonly updated_at: string;
}

interface IssueActivityRow {
  readonly id: string;
  readonly issue_id: string;
  readonly agent_id: string;
  readonly actor_kind: string;
  readonly actor_agent_id: string | null;
  readonly kind: string;
  readonly body: string;
  readonly created_at: string;
}

const ISSUE_STATES = {
  needs_you: "needs_you",
  in_review: "in_review",
  in_progress: "in_progress",
  waiting: "waiting",
  todo: "todo",
  backlog: "backlog",
  done: "done",
  canceled: "canceled",
} as const satisfies Record<AgentIssueState, AgentIssueState>;

const ISSUE_PRIORITIES = {
  urgent: "urgent",
  high: "high",
  normal: "normal",
  low: "low",
  none: "none",
} as const satisfies Record<AgentIssuePriority, AgentIssuePriority>;

const ISSUE_ACTOR_KINDS = {
  user: "user",
  agent: "agent",
} as const satisfies Record<IssueActorKind, IssueActorKind>;

const ISSUE_ACTIVITY_KINDS = {
  comment: "comment",
  created: "created",
  state_changed: "state_changed",
  assignee_changed: "assignee_changed",
  priority_changed: "priority_changed",
  updated: "updated",
} as const satisfies Record<AgentIssueActivityKind, AgentIssueActivityKind>;

const decodeAssignee = (kind: string, agentId: string | null): AgentIssueAssignee => {
  if (kind === "user") return { kind: "user" };
  if (kind === "agent" && agentId !== null && agentId.length > 0) {
    return { kind: "agent", agentId: AgentId.make(agentId) };
  }
  return { kind: "unassigned" };
};

const ISSUE_SELECT_SINGLE = `
  SELECT i.*,
         (SELECT COUNT(*) FROM agent_issue_activities act
          WHERE act.issue_id = i.id AND act.kind = 'comment') AS comment_count,
         ${GITHUB_LINK_COLUMNS}
  FROM agent_issues i
  ${GITHUB_LINK_JOIN}
`;

const ISSUE_LIST_SELECT = `
  SELECT i.*, COALESCE(cc.comment_count, 0) AS comment_count,
         ${GITHUB_LINK_COLUMNS}
  FROM agent_issues i
  ${GITHUB_LINK_JOIN}
  LEFT JOIN (
    SELECT issue_id, COUNT(*) AS comment_count
    FROM agent_issue_activities
    WHERE kind = 'comment'
    GROUP BY issue_id
  ) cc ON cc.issue_id = i.id
`;

const decodeAttachments = Schema.decodeUnknownOption(Schema.Array(UploadedAttachment));

const parseAttachments = (raw: string | null): Pick<AgentIssue, "attachments"> => {
  if (raw === null) return {};
  const decoded = decodeAttachments(safeJsonParse(raw));
  return decoded._tag === "Some" && decoded.value.length > 0 ? { attachments: decoded.value } : {};
};

const githubOf = (row: IssueRow): Pick<AgentIssue, "github"> => {
  const github = githubLinkFromRow(row);
  return github === undefined ? {} : { github };
};

const rowToIssue = (row: IssueRow): AgentIssue => ({
  id: AgentIssueId.make(row.id),
  agentId: AgentId.make(row.agent_id),
  key: row.key,
  link: formatIssueLink(row.key, row.id),
  title: row.title,
  description: row.description,
  state: lookupEnum(ISSUE_STATES, row.state) ?? "backlog",
  priority: lookupEnum(ISSUE_PRIORITIES, row.priority) ?? "normal",
  assignee: decodeAssignee(row.assignee_kind, row.assignee_agent_id),
  createdBy: lookupEnum(ISSUE_ACTOR_KINDS, row.created_by) ?? "user",
  labels: parseStringArray(row.labels_json),
  ...(row.due_date !== null ? { dueDate: row.due_date } : {}),
  ...parseAttachments(row.attachments_json),
  ...(row.related_issue_id !== null
    ? { relatedIssueId: AgentIssueId.make(row.related_issue_id) }
    : {}),
  ...(row.comment_count > 0 ? { commentCount: row.comment_count } : {}),
  ...(row.external_url !== null ? { externalUrl: row.external_url } : {}),
  ...githubOf(row),
  ...(row.assigned_thread_id !== null
    ? { assignedThreadId: ThreadId.make(row.assigned_thread_id) }
    : {}),
  ...omitUndefined({ prNumber: row.pr_number ?? undefined, prUrl: row.pr_url ?? undefined }),
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const rowToActivity = (row: IssueActivityRow): AgentIssueActivity => ({
  id: AgentIssueActivityId.make(row.id),
  issueId: AgentIssueId.make(row.issue_id),
  agentId: AgentId.make(row.agent_id),
  actorKind: lookupEnum(ISSUE_ACTOR_KINDS, row.actor_kind) ?? "user",
  ...(row.actor_agent_id !== null ? { actorAgentId: AgentId.make(row.actor_agent_id) } : {}),
  kind: lookupEnum(ISSUE_ACTIVITY_KINDS, row.kind) ?? "updated",
  body: row.body,
  createdAt: row.created_at,
});

export const issueKeyPrefix = (name: string): string => {
  const cleaned = name
    .normalize("NFKD")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, 4);
  return cleaned.length >= 2 ? cleaned : "TASK";
};

export const nextWorkKey = (db: Database, prefix: string): string => {
  const pattern = `${prefix}-%`;
  const rows = db
    .query<{ readonly key: string | null }, [string, string]>(
      "SELECT key FROM agent_issues WHERE key LIKE ? UNION ALL SELECT key FROM agent_delegations WHERE key LIKE ?",
    )
    .all(pattern, pattern);
  let maxNum = 0;
  const matcher = new RegExp(`^${prefix}-(\\d+)$`);
  for (const row of rows) {
    const match = row.key === null ? null : matcher.exec(row.key);
    if (match !== null) maxNum = Math.max(maxNum, Number.parseInt(match[1]!, 10));
  }
  return `${prefix}-${maxNum + 1}`;
};

export const workKeyPrefix = (db: Database, projectId: string, projectName: string): string =>
  db
    .query<{ readonly thread_code: string | null }, [string]>(
      "SELECT thread_code FROM projects WHERE id = ?",
    )
    .get(projectId)?.thread_code ?? issueKeyPrefix(projectName);

export const nextIssueKey = (db: Database, projectId: string, projectName: string): string =>
  nextWorkKey(db, workKeyPrefix(db, projectId, projectName));

export const listProjectIssues = (db: Database, projectId: string) =>
  db
    .query<IssueRow, [string]>(
      `${ISSUE_SELECT_SINGLE} JOIN agents a ON a.id=i.agent_id WHERE a.project_id=? ORDER BY i.updated_at DESC`,
    )
    .all(projectId)
    .map(rowToIssue);

export const listAllIssues = (db: Database): ReadonlyArray<AgentIssue> =>
  db.query<IssueRow, []>(`${ISSUE_LIST_SELECT} ORDER BY i.updated_at DESC`).all().map(rowToIssue);

export const listIssues = (db: Database, agentId: string): ReadonlyArray<AgentIssue> =>
  db
    .query<IssueRow, [string]>(
      `${ISSUE_SELECT_SINGLE} WHERE i.agent_id = ? ORDER BY i.updated_at DESC`,
    )
    .all(agentId)
    .map(rowToIssue);

export const isUntriagedGithubImport = (issue: AgentIssue): boolean =>
  issue.github !== undefined && issue.assignee.kind === "unassigned";

export const listAgentWorkIssues = (db: Database, agentId: string): ReadonlyArray<AgentIssue> =>
  listIssues(db, agentId).filter((issue) => !isUntriagedGithubImport(issue));

export const listIssuesAssignedToAgent = (
  db: Database,
  agentId: string,
): ReadonlyArray<AgentIssue> =>
  db
    .query<IssueRow, [string, string]>(
      `${ISSUE_SELECT_SINGLE}
       WHERE (i.agent_id = ? OR (i.assignee_kind = 'agent' AND i.assignee_agent_id = ?))
         AND NOT (gl.id IS NOT NULL AND i.assignee_kind = 'unassigned')
       ORDER BY i.updated_at DESC, i.id ASC`,
    )
    .all(agentId, agentId)
    .map(rowToIssue);

export const readIssueById = (
  db: Database,
  agentId: string,
  issueId: string,
): AgentIssue | null => {
  const row = db
    .query<IssueRow, [string, string]>(`${ISSUE_SELECT_SINGLE} WHERE i.id = ? AND i.agent_id = ?`)
    .get(issueId, agentId);
  return row ? rowToIssue(row) : null;
};

export const readIssueByIdOnly = (db: Database, issueId: string): AgentIssue | null => {
  const row = db.query<IssueRow, [string]>(`${ISSUE_SELECT_SINGLE} WHERE i.id = ?`).get(issueId);
  return row ? rowToIssue(row) : null;
};

export const readIssueByKey = (db: Database, agentId: string, key: string): AgentIssue | null => {
  const row = db
    .query<IssueRow, [string, string]>(`${ISSUE_SELECT_SINGLE} WHERE i.key = ? AND i.agent_id = ?`)
    .get(key, agentId);
  return row ? rowToIssue(row) : null;
};

export const insertIssue = (db: Database, issue: AgentIssue): void => {
  db.prepare(
    `INSERT INTO agent_issues
       (id, agent_id, key, title, description, state, priority, assignee_kind, assignee_agent_id,
        created_by, labels_json, due_date, attachments_json, related_issue_id, external_url,
        assigned_thread_id, pr_number, pr_url, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    issue.id,
    issue.agentId,
    issue.key,
    issue.title,
    issue.description,
    issue.state,
    issue.priority,
    issue.assignee.kind,
    issue.assignee.kind === "agent" ? issue.assignee.agentId : null,
    issue.createdBy,
    JSON.stringify(issue.labels),
    issue.dueDate ?? null,
    issue.attachments && issue.attachments.length > 0 ? JSON.stringify(issue.attachments) : null,
    issue.relatedIssueId ?? null,
    issue.externalUrl ?? null,
    issue.assignedThreadId ?? null,
    issue.prNumber ?? null,
    issue.prUrl ?? null,
    issue.createdAt,
    issue.updatedAt,
  );
};

export const updateIssueAttachmentsRow = (db: Database, issue: AgentIssue): void => {
  db.prepare(
    "UPDATE agent_issues SET attachments_json = ?, updated_at = ? WHERE id = ? AND agent_id = ?",
  ).run(JSON.stringify(issue.attachments ?? []), issue.updatedAt, issue.id, issue.agentId);
};

export const updateIssueRow = (db: Database, issue: AgentIssue): void => {
  db.prepare(
    `UPDATE agent_issues
     SET title = ?, description = ?, state = ?, priority = ?, assignee_kind = ?,
         assignee_agent_id = ?, labels_json = ?, due_date = ?, related_issue_id = ?,
         external_url = ?, assigned_thread_id = ?, pr_number = ?, pr_url = ?, updated_at = ?
     WHERE id = ? AND agent_id = ?`,
  ).run(
    issue.title,
    issue.description,
    issue.state,
    issue.priority,
    issue.assignee.kind,
    issue.assignee.kind === "agent" ? issue.assignee.agentId : null,
    JSON.stringify(issue.labels),
    issue.dueDate ?? null,
    issue.relatedIssueId ?? null,
    issue.externalUrl ?? null,
    issue.assignedThreadId ?? null,
    issue.prNumber ?? null,
    issue.prUrl ?? null,
    issue.updatedAt,
    issue.id,
    issue.agentId,
  );
};

export const markTrackingIssue = (db: Database, issueId: string): void => {
  db.prepare("UPDATE agent_issues SET is_tracking = 1 WHERE id = ?").run(issueId);
};

export const isTrackingIssue = (db: Database, issueId: string): boolean =>
  db
    .query<{ readonly is_tracking: number }, [string]>(
      "SELECT is_tracking FROM agent_issues WHERE id = ?",
    )
    .get(issueId)?.is_tracking === 1;

export const deleteIssueRow = (db: Database, agentId: string, issueId: string): void => {
  db.prepare("DELETE FROM agent_issues WHERE id = ? AND agent_id = ?").run(issueId, agentId);
};

export const insertIssueActivity = (db: Database, activity: AgentIssueActivity): void => {
  db.prepare(
    `INSERT INTO agent_issue_activities
       (id, issue_id, agent_id, actor_kind, actor_agent_id, kind, body, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    activity.id,
    activity.issueId,
    activity.agentId,
    activity.actorKind,
    activity.actorAgentId ?? null,
    activity.kind,
    activity.body,
    activity.createdAt,
  );
};

export const listIssueActivities = (
  db: Database,
  issueId: string,
  limit = 100,
): ReadonlyArray<AgentIssueActivity> =>
  db
    .query<IssueActivityRow, [string, number]>(
      "SELECT * FROM agent_issue_activities WHERE issue_id = ? ORDER BY created_at ASC LIMIT ?",
    )
    .all(issueId, limit)
    .map(rowToActivity);

export const listRecentUserIssueActivities = (
  db: Database,
  agentId: string,
  limit = 6,
): ReadonlyArray<{
  readonly activity: AgentIssueActivity;
  readonly issueKey: string;
  readonly issueTitle: string;
}> =>
  db
    .query<
      IssueActivityRow & { readonly issue_key: string; readonly issue_title: string },
      [string, string, number]
    >(
      `SELECT a.*, i.key AS issue_key, i.title AS issue_title
       FROM agent_issue_activities a
       JOIN agent_issues i ON i.id = a.issue_id
       WHERE a.actor_kind = 'user'
         AND (i.agent_id = ? OR (i.assignee_kind = 'agent' AND i.assignee_agent_id = ?))
         AND i.state NOT IN ('done', 'canceled')
       ORDER BY a.created_at DESC, a.id ASC
       LIMIT ?`,
    )
    .all(agentId, agentId, limit)
    .map((row) => ({
      activity: rowToActivity(row),
      issueKey: row.issue_key,
      issueTitle: row.issue_title,
    }));

interface IssueWorker {
  readonly status: string;
  readonly completedAt: string | null;
}

export const listOtherIssueWorkers = (
  db: Database,
  issueId: string,
  delegationId: string,
): ReadonlyArray<IssueWorker> =>
  db
    .query<IssueWorker, [string, string]>(
      "SELECT status, completed_at AS completedAt FROM agent_delegations WHERE issue_id = ? AND id <> ?",
    )
    .all(issueId, delegationId);
