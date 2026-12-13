import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import {
  listThreadsPage,
  readRecentTurnsForThread,
  readThreadById,
} from "../../src/services/threadStore.ts";

const MODEL_JSON = JSON.stringify({
  providerId: "claude-default",
  providerKind: "claude",
  model: "sonnet",
});

const NOW = "2026-12-13T10:00:00.000Z";

const makeDb = (): Database => {
  const db = new Database(":memory:");
  db.run("PRAGMA foreign_keys = ON;");
  applyScuttleMigrations(db);
  db.run(
    `INSERT INTO projects (id, name, path, created_at, updated_at) VALUES
       ('p1', 'One', '/tmp/one', '${NOW}', '${NOW}'),
       ('p2', 'Two', '/tmp/two', '${NOW}', '${NOW}')`,
  );
  db.run(
    `INSERT INTO threads (id, project_id, project_name, title, runtime, branch, cwd, provider_id, provider_kind, model, status_json, created_at, updated_at)
     VALUES
       ('th-a', 'p1', 'One', 'First', 'local', 'main', '/tmp/one', 'claude-default', 'claude', 'sonnet', '{"kind":"idle"}', '${NOW}', '2026-12-13T09:00:00.000Z'),
       ('th-b', 'p1', 'One', 'Second', 'local', 'main', '/tmp/one', 'claude-default', 'claude', 'sonnet', '{"kind":"idle"}', '${NOW}', '2026-12-13T11:00:00.000Z'),
       ('th-c', 'p2', 'Two', 'Third', 'local', 'main', '/tmp/two', 'claude-default', 'claude', 'sonnet', '{"kind":"idle"}', '${NOW}', '2026-12-13T12:00:00.000Z')`,
  );
  return db;
};

const insertTurn = (db: Database, seq: number, prompt: string) => {
  const id = `turn-${seq}`;
  db.query(
    `INSERT INTO turns (id, thread_id, seq, user_message, assistant_message, thinking_text, status, started_at, model_selection_json)
     VALUES (?, 'th-a', ?, ?, ?, '', 'completed', ?, ?)`,
  ).run(id, seq, prompt, `reply ${seq}`, NOW, MODEL_JSON);
  return id;
};

const insertActivity = (db: Database, turnId: string, seq: number, kind: string) =>
  db
    .query(
      `INSERT INTO activities (id, turn_id, thread_id, seq, kind, label, active_label, status, started_at)
       VALUES (?, ?, 'th-a', ?, ?, ?, ?, 'completed', ?)`,
    )
    .run(`${turnId}-act-${seq}`, turnId, seq, kind, `${kind} ${seq}`, `${kind} ${seq}`, NOW);

const insertApproval = (db: Database, turnId: string) =>
  db
    .query(
      `INSERT INTO approvals (id, thread_id, turn_id, kind, title, options_json, status, created_at)
       VALUES (?, 'th-a', ?, 'permission', 'Allow', '[{"id":"allow","label":"Allow"}]', 'resolved', ?)`,
    )
    .run(`${turnId}-approval`, turnId, NOW);

const seedTurns = (db: Database, count: number) => {
  for (let seq = 1; seq <= count; seq += 1) {
    const turnId = insertTurn(db, seq, `prompt ${seq}`);
    insertActivity(db, turnId, 1, "thinking");
    insertActivity(db, turnId, 2, "command");
    insertActivity(db, turnId, 3, "command");
    insertApproval(db, turnId);
  }
};

describe("readRecentTurnsForThread", () => {
  it("returns only the newest turns in ascending order with their children", () => {
    const db = makeDb();
    try {
      seedTurns(db, 5);
      const thread = readThreadById(db, "th-a")!;

      const window = readRecentTurnsForThread(db, thread, 2, true);

      expect(window.turns.map((turn) => turn.userMessage)).toEqual(["prompt 4", "prompt 5"]);
      expect(window.turns[1]?.activities).toHaveLength(3);
      expect(window.turns[1]?.approvals).toHaveLength(1);
      expect(window.toolActivityCounts.size).toBe(0);
    } finally {
      db.close();
    }
  });

  it("skips activity rows but still counts tool activities", () => {
    const db = makeDb();
    try {
      seedTurns(db, 3);
      const thread = readThreadById(db, "th-a")!;

      const window = readRecentTurnsForThread(db, thread, 3, false);

      expect(window.turns).toHaveLength(3);
      expect(window.turns.every((turn) => turn.activities.length === 0)).toBe(true);
      expect([...window.toolActivityCounts.entries()]).toEqual([
        ["turn-1", 2],
        ["turn-2", 2],
        ["turn-3", 2],
      ]);
    } finally {
      db.close();
    }
  });

  it("returns every turn when the limit exceeds the thread", () => {
    const db = makeDb();
    try {
      seedTurns(db, 2);
      const thread = readThreadById(db, "th-a")!;

      expect(readRecentTurnsForThread(db, thread, 50, true).turns).toHaveLength(2);
    } finally {
      db.close();
    }
  });
});

describe("listThreadsPage", () => {
  it("filters by project and orders by recency in SQL", () => {
    const db = makeDb();
    try {
      expect(listThreadsPage(db, { projectId: "p1", limit: 10 }).map((t) => String(t.id))).toEqual([
        "th-b",
        "th-a",
      ]);
      expect(listThreadsPage(db, { limit: 10 }).map((t) => String(t.id))).toEqual([
        "th-c",
        "th-b",
        "th-a",
      ]);
      expect(listThreadsPage(db, { limit: 1 }).map((t) => String(t.id))).toEqual(["th-c"]);
    } finally {
      db.close();
    }
  });
});

describe("delegation correlation indexes", () => {
  it("indexes the question lookup and the delegation recency lookup", () => {
    const db = makeDb();
    try {
      const names = db
        .query<{ readonly name: string }, [string, string]>(
          "SELECT name FROM sqlite_master WHERE type = 'index' AND name IN (?, ?)",
        )
        .all("idx_agent_delegation_questions_parent_turn", "idx_agent_delegations_child_created")
        .map((row) => row.name);
      expect(names.toSorted()).toEqual([
        "idx_agent_delegation_questions_parent_turn",
        "idx_agent_delegations_child_created",
      ]);

      const plan = db
        .query<{ readonly detail: string }, []>(
          `EXPLAIN QUERY PLAN SELECT 1 FROM agent_delegation_questions q
           WHERE q.parent_thread_id = 'th-a' AND q.parent_turn_id = 'turn-1'`,
        )
        .all()
        .map((row) => row.detail)
        .join(" | ");
      expect(plan).toContain("idx_agent_delegation_questions_parent_turn");
    } finally {
      db.close();
    }
  });
});
