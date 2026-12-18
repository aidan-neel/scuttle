import type { Database } from "bun:sqlite";

const ensured = new WeakSet<Database>();

const ensureTable = (db: Database): void => {
  if (ensured.has(db)) return;
  db.run(`
    CREATE TABLE IF NOT EXISTS usage_scan_checkpoints (
      source_key TEXT PRIMARY KEY NOT NULL,
      checkpoint TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
  `);
  ensured.add(db);
};

export const readUsageCheckpoint = (db: Database, key: string): string | null => {
  ensureTable(db);
  const row = db
    .query<{ readonly checkpoint: string }, [string]>(
      "SELECT checkpoint FROM usage_scan_checkpoints WHERE source_key = ?",
    )
    .get(key);
  return row?.checkpoint ?? null;
};

export const writeUsageCheckpoints = (
  db: Database,
  entries: ReadonlyArray<{ readonly key: string; readonly checkpoint: string }>,
): void => {
  if (entries.length === 0) return;
  ensureTable(db);
  const upsert = db.query(
    `INSERT INTO usage_scan_checkpoints (source_key, checkpoint, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(source_key) DO UPDATE SET
       checkpoint = excluded.checkpoint,
       updated_at = excluded.updated_at`,
  );
  const now = new Date().toISOString();
  const tx = db.transaction(() => {
    for (const entry of entries) upsert.run(entry.key, entry.checkpoint, now);
  });
  tx();
};

export const deleteUsageCheckpoints = (db: Database, keys: ReadonlyArray<string>): void => {
  if (keys.length === 0) return;
  ensureTable(db);
  const remove = db.query("DELETE FROM usage_scan_checkpoints WHERE source_key = ?");
  const tx = db.transaction(() => {
    for (const key of keys) remove.run(key);
  });
  tx();
};
