import type { Database } from "bun:sqlite";
import { ensureColumn } from "./legacyDelegationMigration.ts";

const PATH_UNIQUE = /\bpath\s+TEXT\s+NOT\s+NULL\s+UNIQUE\b/i;
const CREATE_PROJECTS = /^CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?["`]?projects["`]?/i;
const PROJECT_SCOPE_INDEXES = `CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_path_environment
  ON projects(path, IFNULL(environment_id, ''));
  CREATE UNIQUE INDEX IF NOT EXISTS idx_projects_scratch_environment
  ON projects(IFNULL(environment_id, '')) WHERE is_scratch = 1`;

export const ensureEnvironmentSchemas = (db: Database): void => {
  ensureColumn(db, "projects", "environment_id", "TEXT");
  ensureColumn(db, "projects", "environment_name", "TEXT");
  ensureColumn(db, "threads", "environment_id", "TEXT");
  ensureColumn(db, "threads", "environment_name", "TEXT");
  ensureColumn(db, "threads", "pending_environment_at", "TEXT");
  ensureColumn(db, "threads", "pending_environment_id", "TEXT");
  ensureColumn(db, "threads", "pending_environment_name", "TEXT");
  ensureColumn(db, "threads", "pending_environment_request_id", "TEXT");
  ensureColumn(db, "threads", "pending_environment_cwd", "TEXT");
  ensureColumn(db, "threads", "pending_environment_project_id", "TEXT");
  ensureColumn(db, "threads", "pending_environment_failure", "TEXT");
  db.run(`
    CREATE TABLE IF NOT EXISTS thread_environment_handoffs (
      id TEXT PRIMARY KEY NOT NULL,
      thread_id TEXT NOT NULL REFERENCES threads(id) ON DELETE CASCADE,
      after_turn_id TEXT REFERENCES turns(id) ON DELETE SET NULL,
      from_environment_id TEXT,
      from_environment_name TEXT,
      to_environment_id TEXT,
      to_environment_name TEXT,
      from_cwd TEXT NOT NULL,
      to_cwd TEXT NOT NULL,
      summary TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_thread_environment_handoffs_thread
    ON thread_environment_handoffs(thread_id, created_at ASC);
  `);
};

const readProjectsSql = (db: Database): string | null =>
  db
    .query<{ readonly sql: string | null }, []>(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'projects'",
    )
    .get()?.sql ?? null;

const countProjects = (db: Database, table: string): number =>
  db.query<{ readonly n: number }, []>(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n ?? 0;

/**
 * Makes a folder path unique per machine rather than overall, so a linked machine can hold a
 * project at a path this machine also uses, and keeps one "No project" folder per machine.
 * Older databases declared `path UNIQUE`, which only a table rebuild removes. It runs outside any transaction because SQLite ignores a
 * `foreign_keys` change inside one, and dropping `projects` with it on would cascade.
 */
export const scopeProjectPathsByEnvironment = (db: Database): void => {
  const sql = readProjectsSql(db);
  if (sql === null) return;
  if (!PATH_UNIQUE.test(sql) || !CREATE_PROJECTS.test(sql)) {
    db.run(PROJECT_SCOPE_INDEXES);
    return;
  }

  const scopedSql = sql
    .replace(CREATE_PROJECTS, "CREATE TABLE projects_scoped")
    .replace(PATH_UNIQUE, "path TEXT NOT NULL");
  const fkWasOn =
    db.query<{ readonly foreign_keys: number }, []>("PRAGMA foreign_keys").get()?.foreign_keys ===
    1;
  if (fkWasOn) db.run("PRAGMA foreign_keys = OFF;");
  try {
    db.transaction(() => {
      const before = countProjects(db, "projects");
      db.run(scopedSql);
      db.run("INSERT INTO projects_scoped SELECT * FROM projects");
      if (countProjects(db, "projects_scoped") !== before) {
        throw new Error("Copying projects into the per-machine path table lost rows.");
      }
      db.run("DROP TABLE projects");
      db.run("ALTER TABLE projects_scoped RENAME TO projects");
      db.run(PROJECT_SCOPE_INDEXES);
    })();
  } finally {
    if (fkWasOn) db.run("PRAGMA foreign_keys = ON;");
  }
};
