import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import type {
  ActivityItem,
  ModelSelection,
  ServerPushEvent,
  Thread,
  ThreadStatus,
  ThreadTurn,
} from "@scuttle/contracts";
import { ProjectId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import type * as EventBus from "../../src/services/EventBus.ts";
import { LiveActivityBuffer } from "../../src/services/liveActivityBuffer.ts";
import { LiveTurnBuffer } from "../../src/services/liveTurnBuffer.ts";
import { insertTurnRow } from "../../src/services/threadStore.ts";
import { readTurnChildren } from "../../src/services/turnQueries.ts";
import { makeTurnRecorder } from "../../src/services/turnRecorder.ts";
import type { ActiveRun } from "../../src/services/turnRunner.ts";

const NOW = "2026-12-13T00:00:00.000Z";
const THREAD_ID = ThreadId.make("thread-1");
const TURN_ID = TurnId.make("turn-1");
const MODEL_SELECTION: ModelSelection = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: "sonnet",
};

const seedDb = (): Database => {
  const db = new Database(":memory:");
  db.run("PRAGMA foreign_keys = ON;");
  applyScuttleMigrations(db);
  db.query(
    "INSERT INTO projects (id, name, path, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
  ).run("project-1", "Scuttle", "/tmp/scuttle", NOW, NOW);
  db.query(
    `INSERT INTO threads
       (id, project_id, project_name, title, runtime, branch, cwd, provider_id, provider_kind, model, status_json, created_at, updated_at)
     VALUES (?, 'project-1', 'Scuttle', 'Thread 1', 'local', 'main', '/tmp/scuttle', 'claude', 'claude', 'sonnet', ?, ?, ?)`,
  ).run(
    THREAD_ID,
    JSON.stringify({ kind: "running", startedAt: NOW, phase: "thinking" }),
    NOW,
    NOW,
  );
  return db;
};

const threadFixture = (): Thread => ({
  id: THREAD_ID,
  projectId: ProjectId.make("project-1"),
  projectName: "Scuttle",
  title: "Thread 1",
  runtime: "local",
  branch: "main",
  cwd: "/tmp/scuttle",
  modelSelection: MODEL_SELECTION,
  runtimeMode: "auto",
  interactionMode: "default",
  status: { kind: "running", startedAt: NOW, phase: "thinking" },
  createdAt: NOW,
  updatedAt: NOW,
});

const turnFixture = (): ThreadTurn => ({
  id: TURN_ID,
  threadId: THREAD_ID,
  userMessage: "Fix the tests",
  assistantMessage: "",
  thinkingText: "",
  status: "running",
  startedAt: NOW,
  modelSelection: MODEL_SELECTION,
  activities: [],
  approvals: [],
});

const makeBus = () => {
  const published: ServerPushEvent[] = [];
  const service = {
    publish: () => Effect.void,
    publishSync: (event: ServerPushEvent) => published.push(event),
    subscribe: () => () => {},
  } satisfies EventBus.EventBus["Service"];
  return { published, service };
};

const setup = () => {
  const db = seedDb();
  const turn = turnFixture();
  insertTurnRow(db, 1, turn);
  const bus = makeBus();
  const statuses: ThreadStatus[] = [];
  const buffer = new LiveActivityBuffer(db, 60_000);
  const textBuffer = new LiveTurnBuffer(db, 60_000);
  const run: ActiveRun = {
    turnId: turn.id,
    origin: "user",
    controller: new AbortController(),
    donePromise: Promise.resolve(),
  };
  const recorder = makeTurnRecorder({
    db,
    eventBus: bus.service,
    liveTurnBuffer: textBuffer,
    liveActivityBuffer: buffer,
    pendingApprovals: new Map(),
    updateThreadStatus: (_threadId, status) => {
      statuses.push(status);
      return null;
    },
    thread: threadFixture(),
    turn,
    turnEpoch: 0,
    run,
    isClosed: () => false,
  });
  const cleanup = () => {
    buffer.dispose();
    textBuffer.dispose();
    db.close();
  };
  return { db, turn, bus, statuses, buffer, recorder, cleanup };
};

const activityEvents = (published: ReadonlyArray<ServerPushEvent>): ActivityItem[] =>
  published.flatMap((event) => (event.kind === "turn.activity" ? [event.activity] : []));

const settle = (
  db: Database,
  recorder: ReturnType<typeof makeTurnRecorder>,
  publish: EventBus.EventBus["Service"]["publishSync"],
  completedAt: string,
  finalStatus: "completed" | "failed",
) => {
  const batch = recorder.prepareSettlement(completedAt, finalStatus);
  const events = db.transaction(() => recorder.applySettlement(batch))();
  recorder.commitSettlement(batch);
  for (const event of [...events, ...batch.events]) publish(event);
};

describe("turnRecorder settlement batch", () => {
  it("writes activities only inside the caller's transaction and publishes after commit", () => {
    const { db, turn, bus, recorder, cleanup } = setup();
    try {
      recorder.handleEvent({
        kind: "activity.started",
        key: "shell-1",
        activityKind: "command",
        label: "Ran tests",
        activeLabel: "Run the unit tests",
      });
      expect(activityEvents(bus.published)).toHaveLength(1);

      const batch = recorder.prepareSettlement("2026-12-13T00:01:00.000Z", "completed");
      expect(readTurnChildren(db, turn.id).activities).toEqual([]);

      expect(() =>
        db.transaction(() => {
          recorder.applySettlement(batch);
          throw new Error("rollback");
        })(),
      ).toThrow("rollback");
      expect(readTurnChildren(db, turn.id).activities).toEqual([]);
      expect(activityEvents(bus.published)).toHaveLength(1);

      db.transaction(() => recorder.applySettlement(batch))();
      const persisted = readTurnChildren(db, turn.id).activities;
      expect(persisted.map((item) => item.status)).toEqual(["completed"]);
      expect(activityEvents(bus.published)).toHaveLength(1);

      recorder.commitSettlement(batch);
      for (const event of batch.events) bus.service.publishSync(event);
      expect(activityEvents(bus.published)).toHaveLength(2);
      expect(activityEvents(bus.published)[1]?.status).toBe("completed");
    } finally {
      cleanup();
    }
  });
});

describe("turnRecorder activity writes", () => {
  it("publishes and reloads a question at the streamed reply offset", () => {
    const { db, turn, bus, recorder, cleanup } = setup();
    try {
      const before = "Ready 🚀";
      recorder.handleEvent({ kind: "assistant.delta", text: before });
      recorder.handleEvent({
        kind: "approval.requested",
        requestId: "pick",
        approvalKind: "question",
        title: "Which project?",
        options: [],
        resolve: () => {},
      });
      recorder.handleEvent({ kind: "assistant.delta", text: "\n\nDone." });

      const event = bus.published.find((item) => item.kind === "approval.updated");
      expect(event?.approval.assistantMessageOffset).toBe(before.length);
      expect(readTurnChildren(db, turn.id).approvals[0]?.assistantMessageOffset).toBe(
        before.length,
      );
    } finally {
      cleanup();
    }
  });

  it("buffers activity writes, publishes every event, and flushes at approvals and settlement", () => {
    const { db, turn, bus, statuses, recorder, cleanup } = setup();
    try {
      recorder.handleEvent({
        kind: "activity.started",
        key: "shell-1",
        activityKind: "command",
        label: "Ran tests",
        activeLabel: "Run the unit tests",
        detail: "bun test",
      });

      expect(readTurnChildren(db, turn.id).activities).toEqual([]);
      expect(statuses).toEqual([{ kind: "running", startedAt: NOW, phase: "working" }]);

      const [started] = activityEvents(bus.published);
      expect(started?.turnId).toBe(TURN_ID);
      expect(started?.threadId).toBe(THREAD_ID);
      expect(started?.kind).toBe("command");
      expect(started?.label).toBe("Ran tests");
      expect(started?.activeLabel).toBe("Run the unit tests");
      expect(started?.detail).toBe("bun test");
      expect(started?.status).toBe("running");
      expect(started?.startedAt).toBeString();

      recorder.handleEvent({
        kind: "activity.updated",
        key: "shell-1",
        status: "completed",
        durationMs: 250,
      });

      expect(readTurnChildren(db, turn.id).activities).toEqual([]);
      const events = activityEvents(bus.published);
      expect(events).toHaveLength(2);
      expect(events[1]?.status).toBe("completed");
      expect(events[1]?.durationMs).toBe(250);
      expect(events[1]?.completedAt).toBeString();

      recorder.handleEvent({
        kind: "approval.requested",
        requestId: "request-1",
        approvalKind: "permission",
        title: "Run the unit tests",
        command: "bun test",
        options: [{ id: "allow", label: "Allow" }],
        resolve: () => {},
      });

      const flushed = readTurnChildren(db, turn.id);
      expect(flushed.activities.map((item) => item.status)).toEqual(["completed"]);
      expect(flushed.activities[0]?.durationMs).toBe(250);
      expect(flushed.approvals).toMatchObject([
        { status: "resolved", selectedOptionId: "allow", command: "bun test" },
      ]);
      expect(statuses).toEqual([{ kind: "running", startedAt: NOW, phase: "working" }]);
      expect(activityEvents(bus.published)).toHaveLength(2);

      recorder.handleEvent({
        kind: "activity.started",
        key: "shell-2",
        activityKind: "command",
        label: "Running lint",
        activeLabel: "Run lint",
      });
      expect(readTurnChildren(db, turn.id).activities).toHaveLength(1);

      settle(db, recorder, bus.service.publishSync, "2026-12-13T00:01:00.000Z", "failed");

      const settled = readTurnChildren(db, turn.id).activities;
      expect(settled).toHaveLength(2);
      expect(settled.map((item) => item.status)).toEqual(["completed", "failed"]);
      const published = activityEvents(bus.published);
      expect(published).toHaveLength(4);

      const byId = new Map(settled.map((item) => [item.id, item]));
      const latestById = new Map<ActivityItem["id"], ActivityItem>();
      for (const event of published) latestById.set(event.id, event);
      expect(latestById.size).toBe(2);
      for (const [id, event] of latestById) {
        const persisted = byId.get(id);
        expect(persisted?.status).toBe(event.status);
        expect(persisted?.label).toBe(event.label);
        expect(persisted?.activeLabel).toBe(event.activeLabel);
        expect(persisted?.completedAt).toBe(event.completedAt);
        expect(persisted?.durationMs).toBe(event.durationMs);
      }
    } finally {
      cleanup();
    }
  });

  it("keeps deltas authoritative while usage is saved during active streaming", async () => {
    const { bus, recorder, cleanup } = setup();
    try {
      await Bun.sleep(510);
      recorder.handleEvent({ kind: "assistant.delta", text: "hello" });
      recorder.handleEvent({ kind: "usage", usage: { inputTokens: 10, outputTokens: 1 } });
      expect(bus.published.some((event) => event.kind === "thread.upserted")).toBe(true);
      expect(bus.published.some((event) => event.kind === "turn.upserted")).toBe(false);
      recorder.handleEvent({ kind: "assistant.replace", text: "updated", author: "model" });
      expect(bus.published.filter((event) => event.kind === "turn.upserted")).toHaveLength(1);
    } finally {
      cleanup();
    }
  });

  it("broadcasts buffered activities and usage once, at settlement, when usage coalesces", () => {
    const { db, turn, bus, recorder, cleanup } = setup();
    try {
      recorder.handleEvent({
        kind: "activity.started",
        key: "shell-1",
        activityKind: "command",
        label: "Ran tests",
        activeLabel: "Run the unit tests",
      });
      expect(readTurnChildren(db, turn.id).activities).toEqual([]);

      recorder.handleEvent({
        kind: "usage",
        usage: { inputTokens: 10, outputTokens: 5 },
      });

      const midBurst = bus.published.filter(
        (event) => event.kind === "turn.upserted" && event.turn.id === turn.id,
      );
      expect(midBurst).toHaveLength(0);
      expect(readTurnChildren(db, turn.id).activities).toEqual([]);

      settle(db, recorder, bus.service.publishSync, "2026-12-13T00:01:00.000Z", "completed");

      const broadcasts = bus.published.filter(
        (event) => event.kind === "turn.upserted" && event.turn.id === turn.id,
      );
      expect(broadcasts).toHaveLength(1);
      const broadcast = broadcasts[0];
      expect(broadcast?.kind === "turn.upserted" ? broadcast.turn.activities : []).toHaveLength(1);
      expect(broadcast?.kind === "turn.upserted" ? broadcast.turn.usage?.inputTokens : null).toBe(
        10,
      );
      expect(readTurnChildren(db, turn.id).activities).toHaveLength(1);
      // The final outcome update owns usage_json, so the settlement broadcast reads it in memory.
      const persistedUsage = db
        .query<{ readonly usage_json: string | null }, [string]>(
          "SELECT usage_json FROM turns WHERE id = ?",
        )
        .get(turn.id);
      expect(persistedUsage?.usage_json).toBeNull();
    } finally {
      cleanup();
    }
  });
});
