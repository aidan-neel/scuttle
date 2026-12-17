import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { ThreadId } from "@scuttle/shared/ids";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { listDescendantWorkerThreadIds } from "../../src/services/threadRewind.ts";

const createTestDatabase = () => {
  const db = new Database(":memory:");
  applyScuttleMigrations(db);
  return db;
};

const insertThread = (db: ReturnType<typeof createTestDatabase>, id: string, title: string) => {
  const now = "2026-12-17T10:00:00.000Z";
  db.prepare(
    `INSERT INTO projects (id, name, path, created_at, updated_at)
     VALUES ('proj-1', 'Scuttle', '/tmp/scuttle', ?, ?)
     ON CONFLICT(id) DO NOTHING`,
  ).run(now, now);
  db.prepare(
    `INSERT INTO threads (
      id, project_id, project_name, title, runtime, branch, cwd,
      provider_id, provider_kind, model, runtime_mode, interaction_mode,
      status_json, created_at, updated_at
    ) VALUES (?, 'proj-1', 'Scuttle', ?, 'local', 'main', '/tmp/scuttle',
      'codex', 'codex', 'gpt-6.3-astra', 'auto', 'default', '{"kind":"idle"}', ?, ?)`,
  ).run(id, title, now, now);
};

const insertDelegation = (
  db: ReturnType<typeof createTestDatabase>,
  id: string,
  parentThreadId: string,
  childThreadId: string,
) => {
  const now = "2026-12-17T10:00:00.000Z";
  db.prepare(
    `INSERT INTO agent_delegations (
      id, agent_id, parent_thread_id, child_thread_id, key, role, kind, title, brief,
      model_selection_json, status, bounce_count, max_bounces, created_at
    ) VALUES (?, NULL, ?, ?, ?, 'worker', 'task', ?, 'brief',
      '{"providerId":"codex","providerKind":"codex","model":"gpt-6.3-astra"}',
      'running', 0, 2, ?)`,
  ).run(id, parentThreadId, childThreadId, `SCUT-${id}`, `Worker ${id}`, now);
};

describe("listDescendantWorkerThreadIds", () => {
  test("collects nested worker threads bottom-up without duplicates", () => {
    const db = createTestDatabase();
    insertThread(db, "parent", "Parent");
    insertThread(db, "child-1", "SCUT-1");
    insertThread(db, "child-2", "SCUT-2");
    insertThread(db, "grandchild-1", "SCUT-3");
    insertThread(db, "unrelated", "Unrelated");

    insertDelegation(db, "1", "parent", "child-1");
    insertDelegation(db, "2", "parent", "child-2");
    insertDelegation(db, "3", "child-1", "grandchild-1");

    expect(listDescendantWorkerThreadIds(db, ThreadId.make("parent"))).toEqual([
      ThreadId.make("grandchild-1"),
      ThreadId.make("child-1"),
      ThreadId.make("child-2"),
    ]);
    expect(listDescendantWorkerThreadIds(db, ThreadId.make("unrelated"))).toEqual([]);
    db.close();
  });
});
