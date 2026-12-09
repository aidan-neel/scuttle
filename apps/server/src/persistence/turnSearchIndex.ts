import type { Database } from "bun:sqlite";

const TURNS_FTS_SQL = `CREATE VIRTUAL TABLE IF NOT EXISTS turns_fts USING fts5(
    turn_id UNINDEXED,
    thread_id UNINDEXED,
    user_message,
    assistant_message
  )`;

const INSERT_NEW_TURN = `INSERT INTO turns_fts(rowid, turn_id, thread_id, user_message, assistant_message)
      VALUES (new.rowid, new.id, new.thread_id, new.user_message, new.assistant_message);`;

const ROWID_DELETE = "DELETE FROM turns_fts WHERE rowid = old.rowid;";

// Streaming flushes rewrite assistant_message several times a second, so a running
// turn is re-indexed only when it settles or its prompt changes.
const TURNS_FTS_TRIGGERS_SQL = `
    CREATE TRIGGER IF NOT EXISTS trg_turns_fts_ai
    AFTER INSERT ON turns
    BEGIN
      ${INSERT_NEW_TURN}
    END;

    CREATE TRIGGER IF NOT EXISTS trg_turns_fts_au
    AFTER UPDATE OF user_message, assistant_message, status ON turns
    WHEN new.user_message IS NOT old.user_message
      OR (new.status != 'running' AND (old.status = 'running' OR new.assistant_message IS NOT old.assistant_message))
    BEGIN
      ${ROWID_DELETE}
      ${INSERT_NEW_TURN}
    END;

    CREATE TRIGGER IF NOT EXISTS trg_turns_fts_ad
    AFTER DELETE ON turns
    BEGIN
      ${ROWID_DELETE}
    END;
`;

const triggerSql = (db: Database, name: string): string | undefined =>
  db
    .query<{ readonly sql: string }, [string]>(
      "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?",
    )
    .get(name)?.sql;

const rebuildTurnSearchIndex = (db: Database): void => {
  db.transaction(() => {
    for (const name of ["trg_turns_fts_ai", "trg_turns_fts_au", "trg_turns_fts_ad"]) {
      db.run(`DROP TRIGGER IF EXISTS ${name}`);
    }
    db.run("DROP TABLE IF EXISTS turns_fts");
    db.run(TURNS_FTS_SQL);
    db.run(
      `INSERT INTO turns_fts(rowid, turn_id, thread_id, user_message, assistant_message)
       SELECT rowid, id, thread_id, user_message, assistant_message FROM turns`,
    );
    db.run(TURNS_FTS_TRIGGERS_SQL);
  })();
};

const countRows = (db: Database, sql: string): number =>
  db.query<{ readonly n: number }, []>(sql).get()?.n ?? 0;

/** Re-syncs rows a crash or external write left out, reading only integer rowids. */
const repairTurnSearchIndex = (db: Database): void => {
  const indexed = countRows(db, "SELECT COUNT(*) AS n FROM turns_fts_docsize");
  if (indexed === countRows(db, "SELECT COUNT(*) AS n FROM turns")) return;
  db.transaction(() => {
    db.run(
      `DELETE FROM turns_fts WHERE rowid IN (
         SELECT id FROM turns_fts_docsize WHERE id NOT IN (SELECT rowid FROM turns))`,
    );
    db.run(
      `INSERT INTO turns_fts(rowid, turn_id, thread_id, user_message, assistant_message)
       SELECT rowid, id, thread_id, user_message, assistant_message FROM turns
       WHERE rowid NOT IN (SELECT id FROM turns_fts_docsize)`,
    );
  })();
};

/** Keeps turns_fts.rowid equal to turns.rowid so trigger deletes are point lookups. */
export const ensureTurnSearchIndex = (db: Database): void => {
  if (!triggerSql(db, "trg_turns_fts_au")?.includes("old.status = 'running'")) {
    rebuildTurnSearchIndex(db);
    return;
  }
  db.run(TURNS_FTS_SQL);
  db.run(TURNS_FTS_TRIGGERS_SQL);
  repairTurnSearchIndex(db);
};
