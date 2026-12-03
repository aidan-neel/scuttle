import type { Database } from "bun:sqlite";
import type { GithubIssueGoneReason } from "@scuttle/contracts";
import { parseStringArray } from "../rowDecoders.ts";

export interface RepoKey {
  readonly host: string;
  readonly owner: string;
  readonly repo: string;
}

export interface LinkRecord {
  readonly id: number;
  readonly issueId: string | null;
  readonly projectId: string;
  readonly host: string;
  readonly owner: string;
  readonly repo: string;
  readonly number: number;
  readonly nodeId: string | null;
  readonly remoteState: "open" | "closed";
  readonly remoteStateReason: string | null;
  readonly remoteTitle: string;
  readonly remoteBody: string;
  readonly remoteLabels: ReadonlyArray<string>;
  readonly baseTitle: string;
  readonly baseBody: string;
  readonly baseLabels: ReadonlyArray<string>;
  readonly remoteUpdatedAt: string | null;
  readonly closedLocalState: "done" | "canceled" | null;
  readonly lastSeenAt: string;
  readonly goneAt: string | null;
  readonly goneReason: GithubIssueGoneReason | null;
  readonly dismissedAt: string | null;
}

interface LinkRow {
  readonly id: number;
  readonly issue_id: string | null;
  readonly project_id: string;
  readonly host: string;
  readonly owner: string;
  readonly repo: string;
  readonly number: number;
  readonly node_id: string | null;
  readonly remote_state: string;
  readonly remote_state_reason: string | null;
  readonly remote_title: string;
  readonly remote_body: string;
  readonly remote_labels_json: string;
  readonly base_title: string;
  readonly base_body: string;
  readonly base_labels_json: string;
  readonly remote_updated_at: string | null;
  readonly closed_local_state: string | null;
  readonly last_seen_at: string;
  readonly gone_at: string | null;
  readonly gone_reason: string | null;
  readonly dismissed_at: string | null;
}

const goneReasonOf = (raw: string | null): GithubIssueGoneReason | null =>
  raw === "deleted" || raw === "transferred" || raw === "replaced" ? raw : null;

const toLink = (row: LinkRow): LinkRecord => ({
  id: row.id,
  issueId: row.issue_id,
  projectId: row.project_id,
  host: row.host,
  owner: row.owner,
  repo: row.repo,
  number: row.number,
  nodeId: row.node_id,
  remoteState: row.remote_state === "closed" ? "closed" : "open",
  remoteStateReason: row.remote_state_reason,
  remoteTitle: row.remote_title,
  remoteBody: row.remote_body,
  remoteLabels: parseStringArray(row.remote_labels_json),
  baseTitle: row.base_title,
  baseBody: row.base_body,
  baseLabels: parseStringArray(row.base_labels_json),
  remoteUpdatedAt: row.remote_updated_at,
  closedLocalState:
    row.closed_local_state === "done" || row.closed_local_state === "canceled"
      ? row.closed_local_state
      : null,
  lastSeenAt: row.last_seen_at,
  goneAt: row.gone_at,
  goneReason: goneReasonOf(row.gone_reason),
  dismissedAt: row.dismissed_at,
});

export const findActiveLink = (
  db: Database,
  projectId: string,
  repo: RepoKey,
  number: number,
): LinkRecord | null => {
  const row = db
    .query<LinkRow, [string, string, string, string, number]>(
      `SELECT * FROM github_issue_links
       WHERE project_id = ? AND host = ? AND owner = ? AND repo = ? AND number = ? AND gone_at IS NULL`,
    )
    .get(projectId, repo.host, repo.owner, repo.repo, number);
  return row === null ? null : toLink(row);
};

export const readLinkByIssueId = (db: Database, issueId: string): LinkRecord | null => {
  const row = db
    .query<LinkRow, [string]>("SELECT * FROM github_issue_links WHERE issue_id = ?")
    .get(issueId);
  return row === null ? null : toLink(row);
};

export const insertLink = (db: Database, link: Omit<LinkRecord, "id">): void => {
  db.prepare(
    `INSERT INTO github_issue_links
       (issue_id, project_id, host, owner, repo, number, node_id, remote_state, remote_state_reason,
        remote_title, remote_body, remote_labels_json, base_title, base_body, base_labels_json,
        remote_updated_at, closed_local_state, last_seen_at, gone_at, gone_reason, dismissed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    link.issueId,
    link.projectId,
    link.host,
    link.owner,
    link.repo,
    link.number,
    link.nodeId,
    link.remoteState,
    link.remoteStateReason,
    link.remoteTitle,
    link.remoteBody,
    JSON.stringify(link.remoteLabels),
    link.baseTitle,
    link.baseBody,
    JSON.stringify(link.baseLabels),
    link.remoteUpdatedAt,
    link.closedLocalState,
    link.lastSeenAt,
    link.goneAt,
    link.goneReason,
    link.dismissedAt,
  );
};

export const saveLink = (db: Database, link: LinkRecord): void => {
  db.prepare(
    `UPDATE github_issue_links SET
       node_id = ?, remote_state = ?, remote_state_reason = ?, remote_title = ?, remote_body = ?,
       remote_labels_json = ?, base_title = ?, base_body = ?, base_labels_json = ?,
       remote_updated_at = ?, closed_local_state = ?, last_seen_at = ?, gone_at = ?, gone_reason = ?,
       dismissed_at = ?
     WHERE id = ?`,
  ).run(
    link.nodeId,
    link.remoteState,
    link.remoteStateReason,
    link.remoteTitle,
    link.remoteBody,
    JSON.stringify(link.remoteLabels),
    link.baseTitle,
    link.baseBody,
    JSON.stringify(link.baseLabels),
    link.remoteUpdatedAt,
    link.closedLocalState,
    link.lastSeenAt,
    link.goneAt,
    link.goneReason,
    link.dismissedAt,
    link.id,
  );
};

export const dismissLinkForIssue = (db: Database, issueId: string, now: string): void => {
  db.prepare("UPDATE github_issue_links SET dismissed_at = ? WHERE issue_id = ?").run(now, issueId);
};

export const deleteOrphanLinks = (db: Database, projectId: string): void => {
  db.prepare(
    "DELETE FROM github_issue_links WHERE project_id = ? AND issue_id IS NULL AND dismissed_at IS NULL",
  ).run(projectId);
};

export const listUnseenOpenLinks = (
  db: Database,
  projectId: string,
  repo: RepoKey,
  seenSince: string,
  limit: number,
): ReadonlyArray<LinkRecord> =>
  db
    .query<LinkRow, [string, string, string, string, string, number]>(
      `SELECT * FROM github_issue_links
       WHERE project_id = ? AND host = ? AND owner = ? AND repo = ?
         AND gone_at IS NULL AND remote_state = 'open' AND issue_id IS NOT NULL AND last_seen_at < ?
       ORDER BY last_seen_at ASC LIMIT ?`,
    )
    .all(projectId, repo.host, repo.owner, repo.repo, seenSince, limit)
    .map(toLink);

export interface LinkCounts {
  readonly open: number;
  readonly gone: number;
}

export const countLinks = (db: Database, projectId: string, repo: RepoKey): LinkCounts => {
  const row = db
    .query<
      { readonly open_count: number; readonly gone_count: number },
      [string, string, string, string]
    >(
      `SELECT
         COALESCE(SUM(CASE WHEN gone_at IS NULL AND remote_state = 'open' AND issue_id IS NOT NULL THEN 1 ELSE 0 END), 0) AS open_count,
         COALESCE(SUM(CASE WHEN gone_at IS NOT NULL AND issue_id IS NOT NULL THEN 1 ELSE 0 END), 0) AS gone_count
       FROM github_issue_links WHERE project_id = ? AND host = ? AND owner = ? AND repo = ?`,
    )
    .get(projectId, repo.host, repo.owner, repo.repo);
  return { open: row?.open_count ?? 0, gone: row?.gone_count ?? 0 };
};
