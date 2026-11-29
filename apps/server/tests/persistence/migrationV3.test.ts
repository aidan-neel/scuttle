import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import {
  allocateEntityKey,
  entityKeyPrefix,
  reserveEntityKey,
} from "../../src/persistence/entityKeys.ts";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";

const NOW = "2026-11-20T00:00:00Z";
const MODEL = '{"providerId":"claude","providerKind":"claude","model":"claude-opus-5-5"}';

const makeV2Database = (): Database => {
  const db = new Database(":memory:");
  db.run("PRAGMA foreign_keys = ON;");
  applyScuttleMigrations(db);
  db.run("DROP INDEX idx_agent_delegations_project_key;");
  db.run("DROP TABLE entity_key_counters;");
  db.run("ALTER TABLE agent_delegations DROP COLUMN key;");
  db.run("ALTER TABLE agent_delegations DROP COLUMN project_id;");
  db.run("ALTER TABLE threads DROP COLUMN worker_summary;");
  db.run("ALTER TABLE threads DROP COLUMN pending_settings_json;");
  db.run("PRAGMA user_version = 2;");
  return db;
};

const insertThread = (db: Database, id: string, title: string) =>
  db
    .query(
      `INSERT INTO threads (id, project_id, project_name, title, runtime, branch, cwd, provider_id, provider_kind, model, status_json, created_at, updated_at)
       VALUES (?, 'p1', 'scuttle', ?, 'local', 'main', '/tmp/p1', 'claude', 'claude', 'claude-opus-5-5', '{"kind":"idle"}', ?, ?)`,
    )
    .run(id, title, NOW, NOW);

const insertAgent = (db: Database, id: string, name: string, primaryThreadId: string) =>
  db
    .query(
      "INSERT INTO agents (id, project_id, name, primary_thread_id, model_selection_json, created_at, updated_at) VALUES (?, 'p1', ?, ?, ?, ?, ?)",
    )
    .run(id, name, primaryThreadId, MODEL, NOW, NOW);

const insertDelegation = (
  db: Database,
  id: string,
  agentId: string | null,
  childThreadId: string,
  title: string,
  createdAt: string,
) =>
  db
    .query(
      `INSERT INTO agent_delegations (id, agent_id, parent_thread_id, child_thread_id, role, kind, title, brief, model_selection_json, status, created_at)
       VALUES (?, ?, 't-scut', ?, 'workhorse', 'task', ?, 'Do it', ?, 'completed', ?)`,
    )
    .run(id, agentId, childThreadId, title, MODEL, createdAt);

describe("entity key prefixes", () => {
  it("takes the first four letters uppercased and skips non-letters", () => {
    expect(entityKeyPrefix("Scuttle")).toBe("SCUT");
    expect(entityKeyPrefix("r2-d2 unit")).toBe("RDUN");
    expect(entityKeyPrefix("élan vital")).toBe("ELAN");
  });

  it("keeps short names and falls back when fewer than two letters remain", () => {
    expect(entityKeyPrefix("Bo")).toBe("BO");
    expect(entityKeyPrefix("X")).toBe("TASK");
    expect(entityKeyPrefix("42")).toBe("TASK");
    expect(entityKeyPrefix("日本")).toBe("TASK");
  });
});

describe("v3 migration", () => {
  it("backfills delegation keys per project prefix after existing issue keys and marks child threads as workers", () => {
    const db = makeV2Database();
    try {
      db.query(
        "INSERT INTO projects (id, name, path, created_at, updated_at) VALUES ('p1', 'scuttle', '/tmp/p1', ?, ?)",
      ).run(NOW, NOW);
      insertThread(db, "t-scut", "Scuttle");
      insertThread(db, "t-bo", "Bo");
      insertThread(db, "c1", "Audit cache");
      insertThread(db, "c2", "Fix flake");
      insertThread(db, "c3", "Plain thread task");
      insertThread(db, "c4", "Bo work");
      insertAgent(db, "a-scut", "Scuttle", "t-scut");
      insertAgent(db, "a-bo", "Bo", "t-bo");
      db.query(
        "INSERT INTO agent_issues (id, agent_id, key, title, created_at, updated_at) VALUES ('i1', 'a-scut', 'SCUT-5', 'Issue', ?, ?)",
      ).run(NOW, NOW);
      insertDelegation(db, "d1", "a-scut", "c1", "Audit cache", "2026-11-20T00:00:01Z");
      insertDelegation(db, "d2", "a-scut", "c2", "Fix flake", "2026-11-20T00:00:02Z");
      insertDelegation(db, "d3", null, "c3", "Plain thread task", "2026-11-20T00:00:03Z");
      insertDelegation(db, "d4", "a-bo", "c4", "Bo work", "2026-11-20T00:00:04Z");

      applyScuttleMigrations(db);

      expect(
        db.query<{ readonly user_version: number }, []>("PRAGMA user_version").get()?.user_version,
      ).toBe(3);
      const keys = db
        .query<{ readonly id: string; readonly key: string; readonly project_id: string }, []>(
          "SELECT id, key, project_id FROM agent_delegations ORDER BY id",
        )
        .all();
      expect(keys).toEqual([
        { id: "d1", key: "SCUT-6", project_id: "p1" },
        { id: "d2", key: "SCUT-7", project_id: "p1" },
        { id: "d3", key: "SCUT-8", project_id: "p1" },
        { id: "d4", key: "BO-1", project_id: "p1" },
      ]);
      const child = db
        .query<{ readonly title: string; readonly worker_summary: string | null }, [string]>(
          "SELECT title, worker_summary FROM threads WHERE id = ?",
        )
        .get("c1");
      expect(child).toEqual({ title: "SCUT-6", worker_summary: "Audit cache" });
      const parent = db
        .query<{ readonly worker_summary: string | null }, [string]>(
          "SELECT worker_summary FROM threads WHERE id = ?",
        )
        .get("t-scut");
      expect(parent?.worker_summary).toBeNull();

      expect(allocateEntityKey(db, "p1", "SCUT")).toBe("SCUT-9");
      expect(() => db.run("UPDATE agent_delegations SET key = 'SCUT-6' WHERE id = 'd2'")).toThrow();
    } finally {
      db.close();
    }
  });

  it("reserves custom keys so the counter never hands them out again", () => {
    const db = new Database(":memory:");
    try {
      applyScuttleMigrations(db);
      db.query(
        "INSERT INTO projects (id, name, path, created_at, updated_at) VALUES ('p1', 'scuttle', '/tmp/p1', ?, ?)",
      ).run(NOW, NOW);
      expect(allocateEntityKey(db, "p1", "SCUT")).toBe("SCUT-1");
      reserveEntityKey(db, "p1", "SCUT-40");
      reserveEntityKey(db, "p1", "SCUT-3");
      expect(allocateEntityKey(db, "p1", "SCUT")).toBe("SCUT-41");
      expect(allocateEntityKey(db, "p1", "BO")).toBe("BO-1");
    } finally {
      db.close();
    }
  });
});
