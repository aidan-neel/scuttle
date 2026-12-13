import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import type { ActivityItem, ThreadTurn } from "@scuttle/contracts";
import { ActivityId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { LiveActivityBuffer } from "../../src/services/liveActivityBuffer.ts";
import { insertTurnRow } from "../../src/services/threadStore.ts";
import { readTurnChildren } from "../../src/services/turnQueries.ts";

const NOW = "2026-12-13T00:00:00.000Z";

const seedDb = (threadIds: ReadonlyArray<string> = ["thread-1"]): Database => {
  const db = new Database(":memory:");
  db.run("PRAGMA foreign_keys = ON;");
  applyScuttleMigrations(db);
  db.query(
    "INSERT INTO projects (id, name, path, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
  ).run("project-1", "Scuttle", "/tmp/scuttle", NOW, NOW);
  for (const threadId of threadIds) {
    db.query(
      `INSERT INTO threads
         (id, project_id, project_name, title, runtime, branch, cwd, provider_id, provider_kind, model, status_json, created_at, updated_at)
       VALUES (?, 'project-1', 'Scuttle', ?, 'local', 'main', '/tmp/scuttle', 'claude', 'claude', 'sonnet', ?, ?, ?)`,
    ).run(threadId, threadId, JSON.stringify({ kind: "idle" }), NOW, NOW);
  }
  return db;
};

const makeTurn = (id: string, threadId: string): ThreadTurn => ({
  id: TurnId.make(id),
  threadId: ThreadId.make(threadId),
  userMessage: "Prompter",
  assistantMessage: "",
  thinkingText: "",
  status: "running",
  startedAt: NOW,
  modelSelection: {
    providerId: ProviderId.make("claude"),
    providerKind: "claude",
    model: "sonnet",
  },
  activities: [],
  approvals: [],
});

const makeActivity = (
  id: string,
  turnId: string,
  threadId: string,
  overrides: Partial<ActivityItem> = {},
): ActivityItem => ({
  id: ActivityId.make(id),
  turnId: TurnId.make(turnId),
  threadId: ThreadId.make(threadId),
  kind: "command",
  label: "Ran tests",
  activeLabel: "Run the unit tests",
  detail: "bun test",
  status: "running",
  startedAt: NOW,
  ...overrides,
});

const activityIds = (db: Database, turnId: TurnId): ReadonlyArray<string> =>
  readTurnChildren(db, turnId).activities.map((item) => String(item.id));

const countActivityWrites = (db: Database): number =>
  db.query<{ readonly n: number }, []>("SELECT n FROM activity_writes").get()?.n ?? 0;

const trackActivityWrites = (db: Database): void => {
  db.run("CREATE TABLE activity_writes (n INTEGER NOT NULL);");
  db.run("INSERT INTO activity_writes VALUES (0);");
  db.run(
    "CREATE TRIGGER count_activity_insert AFTER INSERT ON activities BEGIN UPDATE activity_writes SET n = n + 1; END;",
  );
  db.run(
    "CREATE TRIGGER count_activity_update AFTER UPDATE ON activities BEGIN UPDATE activity_writes SET n = n + 1; END;",
  );
};

describe("LiveActivityBuffer", () => {
  it("coalesces an insert and its updates into one write with the latest values", () => {
    const db = seedDb();
    trackActivityWrites(db);
    const buffer = new LiveActivityBuffer(db, 60_000);
    try {
      const turn = makeTurn("turn-1", "thread-1");
      insertTurnRow(db, 1, turn);

      const started = makeActivity("activity-1", "turn-1", "thread-1");
      buffer.insert(1, started);
      buffer.update({ ...started, label: "Ran tests", durationMs: 120 });
      buffer.update({ ...started, status: "completed", completedAt: NOW, durationMs: 120 });

      expect(readTurnChildren(db, turn.id).activities).toEqual([]);
      expect(countActivityWrites(db)).toBe(0);

      buffer.flushTurn("turn-1");

      const [activity] = readTurnChildren(db, turn.id).activities;
      expect(activity?.id).toBe(ActivityId.make("activity-1"));
      expect(activity?.status).toBe("completed");
      expect(activity?.durationMs).toBe(120);
      expect(activity?.completedAt).toBe(NOW);
      expect(countActivityWrites(db)).toBe(1);

      buffer.update({ ...started, status: "failed", completedAt: NOW, durationMs: 130 });
      buffer.flushTurn("turn-1");
      const [updated] = readTurnChildren(db, turn.id).activities;
      expect(updated?.status).toBe("failed");
      expect(updated?.durationMs).toBe(130);
      expect(countActivityWrites(db)).toBe(2);
    } finally {
      buffer.dispose();
      db.close();
    }
  });

  it("flushes only the requested thread and keeps other threads buffered", () => {
    const db = seedDb(["thread-1", "thread-2"]);
    const buffer = new LiveActivityBuffer(db, 60_000);
    try {
      const first = makeTurn("turn-1", "thread-1");
      const second = makeTurn("turn-2", "thread-2");
      insertTurnRow(db, 1, first);
      insertTurnRow(db, 1, second);
      buffer.insert(1, makeActivity("activity-1", "turn-1", "thread-1"));
      buffer.insert(1, makeActivity("activity-2", "turn-2", "thread-2"));

      buffer.flushThread("thread-1");
      expect(activityIds(db, first.id)).toEqual(["activity-1"]);
      expect(readTurnChildren(db, second.id).activities).toEqual([]);

      buffer.flushAll();
      expect(activityIds(db, second.id)).toEqual(["activity-2"]);
    } finally {
      buffer.dispose();
      db.close();
    }
  });

  it("writes buffered activities on the timer without an explicit flush", async () => {
    const db = seedDb();
    const buffer = new LiveActivityBuffer(db, 15);
    try {
      const turn = makeTurn("turn-1", "thread-1");
      insertTurnRow(db, 1, turn);
      buffer.insert(1, makeActivity("activity-1", "turn-1", "thread-1"));

      await Bun.sleep(60);

      expect(activityIds(db, turn.id)).toEqual(["activity-1"]);
    } finally {
      buffer.dispose();
      db.close();
    }
  });

  it("keeps rows buffered when SQLite rejects the flush and retries them later", () => {
    const db = seedDb();
    const buffer = new LiveActivityBuffer(db, 60_000);
    try {
      const turn = makeTurn("turn-1", "thread-1");
      insertTurnRow(db, 1, turn);
      db.run(
        "CREATE TRIGGER fail_activity_insert BEFORE INSERT ON activities BEGIN SELECT RAISE(ABORT, 'simulated sqlite busy'); END;",
      );

      buffer.insert(1, makeActivity("activity-1", "turn-1", "thread-1"));
      expect(() => buffer.flushTurn("turn-1")).toThrow();
      expect(readTurnChildren(db, turn.id).activities).toEqual([]);

      db.run("DROP TRIGGER fail_activity_insert;");
      buffer.flushTurn("turn-1");
      expect(activityIds(db, turn.id)).toEqual(["activity-1"]);
    } finally {
      buffer.dispose();
      db.close();
    }
  });

  it("flushes pending activities on dispose", () => {
    const db = seedDb();
    const buffer = new LiveActivityBuffer(db, 60_000);
    const turn = makeTurn("turn-1", "thread-1");
    try {
      insertTurnRow(db, 1, turn);
      buffer.insert(1, makeActivity("activity-1", "turn-1", "thread-1"));
      buffer.dispose();
      expect(activityIds(db, turn.id)).toEqual(["activity-1"]);
    } finally {
      db.close();
    }
  });
});
