import type { Database } from "bun:sqlite";
import type { ExternalSkillActivation } from "@scuttle/contracts";

/** What Scuttle knows about one Git-backed skill without reading its checkout. */
export interface ExternalSkillRecord {
  readonly id: string;
  readonly repoUrl: string;
  readonly branch: string;
  readonly checkoutPath: string;
  readonly activation: ExternalSkillActivation;
  readonly autoUpdate: boolean;
  readonly checkIntervalHours: number;
  readonly pinnedCommit: string | null;
  readonly commit: string;
  /** A newer commit the last check found and did not install. */
  readonly availableCommit: string | null;
  readonly lastCheckedAt: string | null;
  readonly lastError: string | null;
}

interface ExternalSkillRow {
  readonly id: string;
  readonly repo_url: string;
  readonly branch: string;
  readonly checkout_path: string;
  readonly activation: string;
  readonly auto_update: number;
  readonly check_interval_hours: number;
  readonly pinned_commit: string | null;
  readonly commit_sha: string;
  readonly available_commit: string | null;
  readonly last_checked_at: string | null;
  readonly last_error: string | null;
}

const toRecord = (row: ExternalSkillRow): ExternalSkillRecord => ({
  id: row.id,
  repoUrl: row.repo_url,
  branch: row.branch,
  checkoutPath: row.checkout_path,
  activation: row.activation === "always" ? "always" : "slash",
  autoUpdate: row.auto_update === 1,
  checkIntervalHours: row.check_interval_hours,
  pinnedCommit: row.pinned_commit,
  commit: row.commit_sha,
  availableCommit: row.available_commit,
  lastCheckedAt: row.last_checked_at,
  lastError: row.last_error,
});

export const listExternalSkillRecords = (db: Database): ReadonlyArray<ExternalSkillRecord> =>
  db.query<ExternalSkillRow, []>("SELECT * FROM external_skills ORDER BY id").all().map(toRecord);

export const readExternalSkillRecord = (db: Database, id: string): ExternalSkillRecord | null => {
  const row = db
    .query<ExternalSkillRow, [string]>("SELECT * FROM external_skills WHERE id = ?")
    .get(id);

  return row === null ? null : toRecord(row);
};

export const insertExternalSkillRecord = (
  db: Database,
  record: ExternalSkillRecord,
  createdAt: string,
): void => {
  db.query(
    `INSERT INTO external_skills (
       id, repo_url, branch, checkout_path, activation, auto_update, check_interval_hours,
       pinned_commit, commit_sha, available_commit, last_checked_at, last_error, created_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    record.id,
    record.repoUrl,
    record.branch,
    record.checkoutPath,
    record.activation,
    record.autoUpdate ? 1 : 0,
    record.checkIntervalHours,
    record.pinnedCommit,
    record.commit,
    record.availableCommit,
    record.lastCheckedAt,
    record.lastError,
    createdAt,
  );
};

export const updateExternalSkillRecord = (db: Database, record: ExternalSkillRecord): void => {
  db.query(
    `UPDATE external_skills SET
       activation = ?, auto_update = ?, check_interval_hours = ?, pinned_commit = ?,
       commit_sha = ?, available_commit = ?, last_checked_at = ?, last_error = ?
     WHERE id = ?`,
  ).run(
    record.activation,
    record.autoUpdate ? 1 : 0,
    record.checkIntervalHours,
    record.pinnedCommit,
    record.commit,
    record.availableCommit,
    record.lastCheckedAt,
    record.lastError,
    record.id,
  );
};

export const deleteExternalSkillRecord = (db: Database, id: string): void => {
  db.query("DELETE FROM external_skills WHERE id = ?").run(id);
};
