import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";

const LEGACY_PROJECTS_SQL = `
  CREATE TABLE projects_legacy (
    id TEXT PRIMARY KEY NOT NULL,
    name TEXT NOT NULL,
    path TEXT NOT NULL UNIQUE,
    is_git_repo INTEGER NOT NULL DEFAULT 0,
    default_branch TEXT NOT NULL DEFAULT 'main',
    last_message TEXT,
    last_activity_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    worktree_setup_script TEXT,
    thread_code TEXT,
    agent_removed INTEGER NOT NULL DEFAULT 0
  )`;

const NOW = "2026-12-07T00:00:00.000Z";

const insertProject = (db: Database, id: string, path: string, environmentId: string | null) =>
  db
    .prepare(
      `INSERT INTO projects (id, name, path, environment_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(id, id, path, environmentId, NOW, NOW);

const insertScratch = (db: Database, id: string, environmentId: string | null) =>
  db
    .prepare(
      `INSERT INTO projects (id, name, path, is_scratch, environment_id, created_at, updated_at)
       VALUES (?, 'No project', ?, 1, ?, ?, ?)`,
    )
    .run(id, `/scratch/${id}`, environmentId, NOW, NOW);

const insertThread = (db: Database, id: string, projectId: string) =>
  db
    .prepare(
      `INSERT INTO threads
         (id, project_id, project_name, title, runtime, branch, cwd, provider_id, provider_kind, model,
          status_json, created_at, updated_at)
       VALUES (?, ?, 'p', 't', 'local', 'main', '/repo', 'claude', 'claude', 'm', '{"kind":"idle"}', ?, ?)`,
    )
    .run(id, projectId, NOW, NOW);

/** Puts `projects` back in the shape releases before linked environments shipped. */
const downgradeProjects = (db: Database) => {
  db.run("PRAGMA foreign_keys = OFF;");
  db.run(LEGACY_PROJECTS_SQL);
  db.run(`INSERT INTO projects_legacy
    SELECT id, name, path, is_git_repo, default_branch, last_message, last_activity_at, created_at,
           updated_at, worktree_setup_script, thread_code, agent_removed FROM projects`);
  db.run("DROP TABLE projects");
  db.run("ALTER TABLE projects_legacy RENAME TO projects");
  db.run("PRAGMA foreign_keys = ON;");
};

const columnsOf = (db: Database, table: string) =>
  db
    .query<{ readonly name: string }, []>(`PRAGMA table_info(${table})`)
    .all()
    .map((column) => column.name);

const migratedLegacyDb = () => {
  const db = new Database(":memory:");
  db.run("PRAGMA foreign_keys = ON;");
  applyScuttleMigrations(db);
  db.prepare(
    `INSERT INTO projects (id, name, path, created_at, updated_at) VALUES ('p1', 'p1', '/repo', ?, ?)`,
  ).run(NOW, NOW);
  insertThread(db, "t1", "p1");
  downgradeProjects(db);
  applyScuttleMigrations(db);

  return db;
};

describe("environment migration", () => {
  it("keeps existing projects and threads on this machine after upgrading a legacy database", () => {
    const db = migratedLegacyDb();
    try {
      expect(columnsOf(db, "projects")).toEqual(
        expect.arrayContaining(["environment_id", "environment_name", "thread_code"]),
      );
      expect(columnsOf(db, "threads")).toEqual(
        expect.arrayContaining(["environment_id", "environment_name"]),
      );
      const project = db
        .query<{ readonly path: string; readonly environment_id: string | null }, []>(
          "SELECT path, environment_id FROM projects WHERE id = 'p1'",
        )
        .get();
      expect(project).toEqual({ path: "/repo", environment_id: null });
      const thread = db
        .query<{ readonly environment_id: string | null }, []>(
          "SELECT environment_id FROM threads WHERE id = 't1'",
        )
        .get();
      expect(thread).toEqual({ environment_id: null });
      expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
    } finally {
      db.close();
    }
  });

  it("lets a linked machine reuse a path while one machine still holds it once", () => {
    const db = migratedLegacyDb();
    try {
      insertProject(db, "p2", "/repo", "env-1");
      expect(() => insertProject(db, "p3", "/repo", null)).toThrow();
      expect(() => insertProject(db, "p4", "/repo", "env-1")).toThrow();
    } finally {
      db.close();
    }
  });

  it("drops the path-only unique constraint from a legacy database", () => {
    const db = migratedLegacyDb();
    try {
      const constraints = db
        .query<{ readonly origin: string }, []>("PRAGMA index_list('projects')")
        .all()
        .filter((index) => index.origin === "u");
      expect(constraints).toEqual([]);
    } finally {
      db.close();
    }
  });

  it("still cascades a project delete to its threads after the table rebuild", () => {
    const db = migratedLegacyDb();
    try {
      db.run("DELETE FROM projects WHERE id = 'p1'");
      const left = db.query<{ readonly n: number }, []>("SELECT COUNT(*) AS n FROM threads").get();
      expect(left?.n).toBe(0);
    } finally {
      db.close();
    }
  });

  it("scopes paths by machine on a fresh database and stays idempotent", () => {
    const db = new Database(":memory:");
    try {
      db.run("PRAGMA foreign_keys = ON;");
      applyScuttleMigrations(db);
      applyScuttleMigrations(db);
      insertProject(db, "local", "/repo", null);
      insertProject(db, "remote", "/repo", "env-1");
      const indexes = db
        .query<{ readonly name: string; readonly unique: number; readonly origin: string }, []>(
          "PRAGMA index_list('projects')",
        )
        .all();
      expect(indexes.find((index) => index.name === "idx_projects_path_environment")?.unique).toBe(
        1,
      );
      expect(indexes.some((index) => index.origin === "u")).toBe(false);
    } finally {
      db.close();
    }
  });

  it("adds the scratch flag to a legacy database and leaves existing projects as folders", () => {
    const db = migratedLegacyDb();
    try {
      expect(columnsOf(db, "projects")).toContain("is_scratch");
      const project = db
        .query<{ readonly is_scratch: number }, []>(
          "SELECT is_scratch FROM projects WHERE id = 'p1'",
        )
        .get();
      expect(project).toEqual({ is_scratch: 0 });
    } finally {
      db.close();
    }
  });

  it("keeps one scratch project per machine across repeated migrations", () => {
    const db = migratedLegacyDb();
    try {
      applyScuttleMigrations(db);
      insertScratch(db, "scratch-local", null);
      insertScratch(db, "scratch-remote", "env-1");
      expect(() => insertScratch(db, "scratch-local-2", null)).toThrow();
      expect(() => insertScratch(db, "scratch-remote-2", "env-1")).toThrow();
    } finally {
      db.close();
    }
  });

  it("creates the handoff table that drops a thread's moves with the thread", () => {
    const db = migratedLegacyDb();
    try {
      db.prepare(
        `INSERT INTO thread_environment_handoffs
           (id, thread_id, from_cwd, to_cwd, summary, created_at)
         VALUES ('h1', 't1', '/a', '/b', 'note', ?)`,
      ).run(NOW);
      db.run("DELETE FROM threads WHERE id = 't1'");
      const left = db
        .query<{ readonly n: number }, []>("SELECT COUNT(*) AS n FROM thread_environment_handoffs")
        .get();
      expect(left?.n).toBe(0);
    } finally {
      db.close();
    }
  });
});
