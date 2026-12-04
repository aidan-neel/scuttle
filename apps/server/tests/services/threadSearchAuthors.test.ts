import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { searchThreadsInDb } from "../../src/services/threadSearch.ts";

const NOW = "2026-12-03T10:00:00.000Z";
const MODEL_JSON = JSON.stringify({
  providerId: "claude",
  providerKind: "claude",
  model: "claude-opus-5-5",
});

const makeDb = () => {
  const db = new Database(":memory:");
  db.run("PRAGMA foreign_keys = ON;");
  applyScuttleMigrations(db);
  db.query(
    `INSERT INTO projects (id, name, path, is_git_repo, default_branch, created_at, updated_at)
     VALUES ('proj', 'Scuttle', '/tmp/scuttle', 1, 'main', ?, ?)`,
  ).run(NOW, NOW);
  return db;
};

const insertThread = (db: Database, id: string, title: string) =>
  db
    .query(
      `INSERT INTO threads (id, project_id, project_name, title, runtime, branch, cwd, provider_id, provider_kind, model, status_json, created_at, updated_at)
       VALUES (?, 'proj', 'Scuttle', ?, 'local', 'main', '/tmp/scuttle', 'claude', 'claude', 'claude-opus-5-5', '{"kind":"idle"}', ?, ?)`,
    )
    .run(id, title, NOW, NOW);

const insertTurn = (db: Database, threadId: string, seq: number, origin: string, prompt: string) =>
  db
    .query(
      `INSERT INTO turns (id, thread_id, seq, user_message, assistant_message, status, started_at, completed_at, model_selection_json, origin)
       VALUES (?, ?, ?, ?, 'Done.', 'completed', ?, ?, ?, ?)`,
    )
    .run(`${threadId}-turn-${seq}`, threadId, seq, prompt, NOW, NOW, MODEL_JSON, origin);

const delegate = (
  db: Database,
  parentThreadId: string,
  childThreadId: string,
  agentId: string | null,
) =>
  db
    .query(
      `INSERT INTO agent_delegations (id, agent_id, parent_thread_id, child_thread_id, role, kind, title, brief, model_selection_json, status, created_at)
       VALUES (?, ?, ?, ?, 'workhorse', 'task', 'Worker', 'Brief', ?, 'running', ?)`,
    )
    .run(`del-${childThreadId}`, agentId, parentThreadId, childThreadId, MODEL_JSON, NOW);

const seedWorker = (db: Database, parent: { readonly botName: string } | null) => {
  insertThread(db, "parent", "Parent");
  if (parent !== null) {
    db.query(
      `INSERT INTO agents (id, project_id, name, primary_thread_id, model_selection_json, created_at, updated_at)
       VALUES ('bot', 'proj', ?, 'parent', ?, ?, ?)`,
    ).run(parent.botName, MODEL_JSON, NOW, NOW);
  }
  insertThread(db, "worker", "SCU-1 Worker");
  delegate(db, "parent", "worker", parent === null ? null : "bot");
  insertTurn(db, "worker", 1, "user", "Brief: refactor the quartz pipeline");
  insertTurn(db, "worker", 2, "agent", "Steer: also cover the obsidian cache");
  insertTurn(db, "worker", 3, "user", "Human follow-up about the basalt tests");
};

const firstMatch = (db: Database, query: string) => searchThreadsInDb(db, query).matches[0];

describe("thread search prompt authors", () => {
  test("credits a bot worker's brief and steers to the parent bot by name", () => {
    const db = makeDb();
    seedWorker(db, { botName: "Sivir Builder" });

    expect(firstMatch(db, "quartz")).toMatchObject({
      role: "user",
      origin: "agent",
      authorName: "Sivir Builder",
    });
    expect(firstMatch(db, "obsidian")).toMatchObject({
      role: "user",
      origin: "agent",
      authorName: "Sivir Builder",
    });
  });

  test("keeps a person's own message in a worker thread as theirs", () => {
    const db = makeDb();
    seedWorker(db, { botName: "Sivir Builder" });

    const match = firstMatch(db, "basalt");
    expect(match).toMatchObject({ role: "user", origin: "user" });
    expect(match?.authorName).toBeUndefined();
  });

  test("marks a plain thread worker's brief as agent-written without a bot name", () => {
    const db = makeDb();
    seedWorker(db, null);

    const match = firstMatch(db, "quartz");
    expect(match).toMatchObject({ role: "user", origin: "agent" });
    expect(match?.authorName).toBeUndefined();
  });

  test("leaves the first prompt of an ordinary thread to the person", () => {
    const db = makeDb();
    insertThread(db, "plain", "Plain");
    insertTurn(db, "plain", 1, "user", "Refactor the quartz pipeline");

    const match = firstMatch(db, "quartz");
    expect(match).toMatchObject({ role: "user", origin: "user" });
    expect(match?.authorName).toBeUndefined();
  });
});
