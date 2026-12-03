import type { Database } from "bun:sqlite";
import { lookupEnum } from "../rowDecoders.ts";
import type { RepoKey } from "./linkStore.ts";

type SyncStatusKind =
  | "pending"
  | "not-github"
  | "off"
  | "no-agent"
  | "waiting-login"
  | "importing"
  | "synced"
  | "error";

export interface SyncRecord {
  readonly projectId: string;
  readonly enabled: boolean;
  readonly repo: RepoKey | null;
  readonly agentId: string | null;
  readonly fullDone: boolean;
  readonly fullStartedAt: string | null;
  readonly fullCursor: string | null;
  readonly fullImported: number;
  readonly openEstimate: number | null;
  readonly lastFullAt: string | null;
  readonly since: string | null;
  readonly probeEtag: string | null;
  readonly statusKind: SyncStatusKind;
  readonly statusDetail: string | null;
  readonly statusCode: string | null;
  readonly lastSyncedAt: string | null;
  readonly nextAttemptAt: string | null;
  readonly ratePauseUntil: string | null;
  readonly consecutiveFailures: number;
}

interface SyncRow {
  readonly project_id: string;
  readonly enabled: number;
  readonly host: string | null;
  readonly owner: string | null;
  readonly repo: string | null;
  readonly agent_id: string | null;
  readonly full_done: number;
  readonly full_started_at: string | null;
  readonly full_cursor: string | null;
  readonly full_imported: number;
  readonly open_estimate: number | null;
  readonly last_full_at: string | null;
  readonly since: string | null;
  readonly probe_etag: string | null;
  readonly status_kind: string;
  readonly status_detail: string | null;
  readonly status_code: string | null;
  readonly last_synced_at: string | null;
  readonly next_attempt_at: string | null;
  readonly rate_pause_until: string | null;
  readonly consecutive_failures: number;
}

const SYNC_STATUS_KINDS = {
  pending: "pending",
  "not-github": "not-github",
  off: "off",
  "no-agent": "no-agent",
  "waiting-login": "waiting-login",
  importing: "importing",
  synced: "synced",
  error: "error",
} as const satisfies Record<SyncStatusKind, SyncStatusKind>;

const toRecord = (row: SyncRow): SyncRecord => ({
  projectId: row.project_id,
  enabled: row.enabled === 1,
  repo:
    row.host !== null && row.owner !== null && row.repo !== null
      ? { host: row.host, owner: row.owner, repo: row.repo }
      : null,
  agentId: row.agent_id,
  fullDone: row.full_done === 1,
  fullStartedAt: row.full_started_at,
  fullCursor: row.full_cursor,
  fullImported: row.full_imported,
  openEstimate: row.open_estimate,
  lastFullAt: row.last_full_at,
  since: row.since,
  probeEtag: row.probe_etag,
  statusKind: lookupEnum(SYNC_STATUS_KINDS, row.status_kind) ?? "pending",
  statusDetail: row.status_detail,
  statusCode: row.status_code,
  lastSyncedAt: row.last_synced_at,
  nextAttemptAt: row.next_attempt_at,
  ratePauseUntil: row.rate_pause_until,
  consecutiveFailures: row.consecutive_failures,
});

export const ensureSyncRows = (db: Database, now: string): void => {
  db.query(
    `INSERT OR IGNORE INTO github_issue_sync (project_id, updated_at)
     SELECT id, ? FROM projects`,
  ).run(now);
};

export const readSync = (db: Database, projectId: string): SyncRecord | null => {
  const row = db
    .query<SyncRow, [string]>("SELECT * FROM github_issue_sync WHERE project_id = ?")
    .get(projectId);
  return row === null ? null : toRecord(row);
};

export const requireSync = (db: Database, projectId: string, now: string): SyncRecord => {
  db.query("INSERT OR IGNORE INTO github_issue_sync (project_id, updated_at) VALUES (?, ?)").run(
    projectId,
    now,
  );
  return readSync(db, projectId)!;
};

export const listDueSync = (db: Database, now: string, limit: number): ReadonlyArray<SyncRecord> =>
  db
    .query<SyncRow, [string, number]>(
      `SELECT s.* FROM github_issue_sync s
       JOIN projects p ON p.id = s.project_id
       WHERE s.enabled = 1 AND (s.next_attempt_at IS NULL OR s.next_attempt_at <= ?)
       ORDER BY s.next_attempt_at IS NULL DESC, s.next_attempt_at ASC LIMIT ?`,
    )
    .all(now, limit)
    .map(toRecord);

const COLUMNS: Readonly<Record<keyof Omit<SyncRecord, "projectId" | "repo">, string>> = {
  enabled: "enabled",
  agentId: "agent_id",
  fullDone: "full_done",
  fullStartedAt: "full_started_at",
  fullCursor: "full_cursor",
  fullImported: "full_imported",
  openEstimate: "open_estimate",
  lastFullAt: "last_full_at",
  since: "since",
  probeEtag: "probe_etag",
  statusKind: "status_kind",
  statusDetail: "status_detail",
  statusCode: "status_code",
  lastSyncedAt: "last_synced_at",
  nextAttemptAt: "next_attempt_at",
  ratePauseUntil: "rate_pause_until",
  consecutiveFailures: "consecutive_failures",
};

export type SyncPatch = Partial<Omit<SyncRecord, "projectId" | "repo">> & {
  readonly repo?: RepoKey | null;
};

export const patchSync = (db: Database, projectId: string, patch: SyncPatch, now: string): void => {
  const sets: string[] = ["updated_at = ?"];
  const values: Array<string | number | null> = [now];
  for (const [key, column] of Object.entries(COLUMNS)) {
    if (!Object.hasOwn(patch, key)) continue;
    const value = patch[key as keyof typeof COLUMNS];
    sets.push(`${column} = ?`);
    values.push(typeof value === "boolean" ? (value ? 1 : 0) : (value ?? null));
  }
  if (Object.hasOwn(patch, "repo")) {
    sets.push("host = ?", "owner = ?", "repo = ?");
    values.push(patch.repo?.host ?? null, patch.repo?.owner ?? null, patch.repo?.repo ?? null);
  }
  db.prepare(`UPDATE github_issue_sync SET ${sets.join(", ")} WHERE project_id = ?`).run(
    ...values,
    projectId,
  );
};

export const hostRatePause = (db: Database, host: string, now: string): string | null =>
  db
    .query<{ readonly until: string | null }, [string, string]>(
      "SELECT MAX(rate_pause_until) AS until FROM github_issue_sync WHERE host = ? AND rate_pause_until > ?",
    )
    .get(host, now)?.until ?? null;

export const primaryAgentId = (db: Database, projectId: string): string | null =>
  db
    .query<{ readonly id: string }, [string]>(
      "SELECT id FROM agents WHERE project_id = ? ORDER BY created_at ASC, id ASC LIMIT 1",
    )
    .get(projectId)?.id ?? null;

export const projectHasRecentActivity = (
  db: Database,
  projectId: string,
  sinceIso: string,
): boolean =>
  db
    .query<{ readonly present: number }, [string, string]>(
      `SELECT 1 AS present FROM threads
       WHERE project_id = ? AND (status_json != '{"kind":"idle"}' OR updated_at > ?) LIMIT 1`,
    )
    .get(projectId, sinceIso) !== null;
