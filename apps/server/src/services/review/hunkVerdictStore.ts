import type { Database } from "bun:sqlite";
import { createHash, randomUUID } from "node:crypto";

export interface HunkVerdictInput {
  readonly threadId: string;
  readonly filePath: string;
  readonly contentHash: string;
  readonly verdict: string;
  readonly comment?: string | null;
}

export interface HunkVerdict extends HunkVerdictInput {
  readonly id: string;
  readonly comment: string | null;
  readonly updatedAt: string;
}

export const computeHunkContentHash = (
  filePath: string,
  normalizedHunkLines: readonly string[],
) => {
  const changes = normalizedHunkLines
    .map((line) => line.replace(/\r$/, ""))
    .filter((line) => line.startsWith("+") || line.startsWith("-"));
  return createHash("sha256")
    .update(JSON.stringify([filePath, changes]))
    .digest("hex");
};

const ensureTable = (db: Database) => {
  db.run(`CREATE TABLE IF NOT EXISTS hunk_verdicts (
 id TEXT PRIMARY KEY, thread_id TEXT NOT NULL, file_path TEXT NOT NULL,
 content_hash TEXT NOT NULL, verdict TEXT NOT NULL, comment TEXT, updated_at TEXT NOT NULL,
 UNIQUE(thread_id,file_path,content_hash))`);
};

const columns =
  "id,thread_id AS threadId,file_path AS filePath,content_hash AS contentHash,verdict,comment,updated_at AS updatedAt";

export const upsertHunkVerdict = (db: Database, input: HunkVerdictInput) => {
  ensureTable(db);
  return db
    .query<HunkVerdict, [string, string, string, string, string, string | null, string]>(`
 INSERT INTO hunk_verdicts (id,thread_id,file_path,content_hash,verdict,comment,updated_at)
 VALUES (?,?,?,?,?,?,?)
 ON CONFLICT(thread_id,file_path,content_hash) DO UPDATE SET
 verdict=excluded.verdict,comment=excluded.comment,updated_at=excluded.updated_at
 RETURNING ${columns}`)
    .get(
      randomUUID(),
      input.threadId,
      input.filePath,
      input.contentHash,
      input.verdict,
      input.comment ?? null,
      new Date().toISOString(),
    );
};

export const listHunkVerdicts = (db: Database, threadId: string) => {
  ensureTable(db);
  return db
    .query<HunkVerdict, [string]>(
      `SELECT ${columns} FROM hunk_verdicts WHERE thread_id=? ORDER BY updated_at,rowid`,
    )
    .all(threadId);
};

export const deleteHunkVerdict = (
  db: Database,
  threadId: string,
  filePath: string,
  contentHash: string,
) => {
  ensureTable(db);
  return db.run("DELETE FROM hunk_verdicts WHERE thread_id=? AND file_path=? AND content_hash=?", [
    threadId,
    filePath,
    contentHash,
  ]).changes;
};

export const clearHunkVerdicts = (db: Database, threadId: string) => {
  ensureTable(db);
  return db.run("DELETE FROM hunk_verdicts WHERE thread_id=?", [threadId]).changes;
};
