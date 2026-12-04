import { Database } from "bun:sqlite";
import { afterEach, expect, it, setSystemTime, spyOn } from "bun:test";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { recoverInterruptedThreads } from "../../src/services/threadStore.ts";

const threadId = "3808e6d5-1f0e-4c1e-9d43-6f2a4f1f8a10";
const turnId = "9a5b7c1d-2e3f-4a5b-8c6d-7e8f9a0b1c2d";
const startedAt = "2026-12-04T07:59:41.000Z";
const relaunchedAt = "2026-12-04T08:00:14.000Z";

const makeDbWithRunningTurn = () => {
  const db = new Database(":memory:");
  applyScuttleMigrations(db);
  db.query(
    "INSERT INTO projects (id, name, path, created_at, updated_at) VALUES ('p1', 'p', '/p', ?1, ?1)",
  ).run(startedAt);
  db.query(
    `INSERT INTO threads (id, project_id, project_name, title, runtime, branch, cwd, provider_id,
       provider_kind, model, status_json, created_at, updated_at)
     VALUES (?1, 'p1', 'p', 't', 'local', 'main', '/p', 'claude', 'claude', 'claude-opus-5-5',
       '{"kind":"running"}', ?2, ?2)`,
  ).run(threadId, startedAt);
  db.query(
    `INSERT INTO turns (id, thread_id, seq, user_message, status, started_at, model_selection_json, assistant_message)
     VALUES (?1, ?2, 1, 'go', 'running', ?3, ?4, '')`,
  ).run(
    turnId,
    threadId,
    startedAt,
    JSON.stringify({ providerId: "claude", providerKind: "claude", model: "claude-opus-5-5" }),
  );
  return db;
};

afterEach(() => {
  setSystemTime();
});

it("logs a restart finish for each turn the server interrupted on startup", () => {
  using info = spyOn(console, "info").mockImplementation(() => undefined);
  setSystemTime(new Date(relaunchedAt));

  recoverInterruptedThreads(makeDbWithRunningTurn());

  expect(info.mock.calls).toEqual([
    [
      `${relaunchedAt} [scuttle] event=turn.finished threadId=${threadId} turnId=${turnId} status=interrupted reason=restart durationMs=33000`,
    ],
  ]);
});

it("logs nothing on startup when no turn was running", () => {
  using info = spyOn(console, "info").mockImplementation(() => undefined);
  const db = makeDbWithRunningTurn();
  recoverInterruptedThreads(db);
  info.mockClear();

  recoverInterruptedThreads(db);

  expect(info).not.toHaveBeenCalled();
});
