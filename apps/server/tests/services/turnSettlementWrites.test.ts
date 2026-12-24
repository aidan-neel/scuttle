import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { ModelSelection, ServerPushEvent, Thread, ThreadTurn } from "@scuttle/contracts";
import { ProjectId, ProviderId, ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import type * as EventBus from "../../src/services/EventBus.ts";
import { LiveActivityBuffer } from "../../src/services/liveActivityBuffer.ts";
import { LiveTurnBuffer } from "../../src/services/liveTurnBuffer.ts";
import { insertTurnRow } from "../../src/services/threadStore.ts";
import { recordHarnessResult } from "../../src/services/turnCost.ts";
import { readTurnById } from "../../src/services/turnQueries.ts";
import { makeTurnRecorder } from "../../src/services/turnRecorder.ts";
import type { ActiveRun } from "../../src/services/turnRunner.ts";
import { persistSettledTurn } from "../../src/services/turnRunnerHelpers.ts";
import { removeDir } from "../support/removeDir.ts";

const NOW = "2026-12-13T00:00:00.000Z";
const COMPLETED_AT = "2026-12-13T00:01:00.000Z";
const THREAD = ThreadId.make("thread-1");
const TURN = TurnId.make("turn-1");
const MODEL_SELECTION: ModelSelection = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: "sonnet",
};

const seedDb = (db: Database): void => {
  db.run("PRAGMA foreign_keys = ON;");
  applyScuttleMigrations(db);
  db.query(
    "INSERT INTO projects (id, name, path, created_at, updated_at) VALUES (?, ?, ?, ?, ?)",
  ).run("project-1", "Scuttle", "/tmp/scuttle", NOW, NOW);
  db.query(
    `INSERT INTO threads
       (id, project_id, project_name, title, runtime, branch, cwd, provider_id, provider_kind, model, status_json, created_at, updated_at)
     VALUES (?, 'project-1', 'Scuttle', 'Thread 1', 'local', 'main', '/tmp/scuttle', 'claude', 'claude', 'sonnet', ?, ?, ?)`,
  ).run(THREAD, JSON.stringify({ kind: "running", startedAt: NOW, phase: "thinking" }), NOW, NOW);
};

const memoryDb = (): Database => {
  const db = new Database(":memory:");
  seedDb(db);
  return db;
};

const fileDb = (): { readonly db: Database; readonly path: string } => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-settlement-write-"));
  const path = NodePath.join(dir, "scuttle.db");
  const db = new Database(path, { create: true });
  db.run("PRAGMA journal_mode = WAL;");
  seedDb(db);
  return { db, path };
};

const threadFixture = (): Thread => ({
  id: THREAD,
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
  id: TURN,
  threadId: THREAD,
  userMessage: "Run fifty tools",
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

const setup = (db: Database) => {
  const turn = turnFixture();
  insertTurnRow(db, 1, turn);
  const bus = makeBus();
  const activityBuffer = new LiveActivityBuffer(db, 60_000);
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
    liveActivityBuffer: activityBuffer,
    pendingApprovals: new Map(),
    updateThreadStatus: (_threadId, _status) => null,
    thread: threadFixture(),
    turn,
    turnEpoch: 0,
    run,
    isClosed: () => false,
  });
  const cleanup = () => {
    activityBuffer.dispose();
    textBuffer.dispose();
    db.close();
  };
  return { turn, bus, activityBuffer, textBuffer, recorder, cleanup };
};

const toolBurst = (recorder: ReturnType<typeof makeTurnRecorder>, count: number): void => {
  for (let index = 0; index < count; index += 1) {
    recorder.handleEvent({ kind: "assistant.delta", text: `tool ${index} ` });
    recorder.handleEvent({
      kind: "activity.started",
      key: `tool-${index}`,
      activityKind: "tool",
      label: `Tool ${index}`,
      activeLabel: `Running tool ${index}`,
    });
    recorder.handleEvent({
      kind: "activity.updated",
      key: `tool-${index}`,
      status: "completed",
      durationMs: 5,
    });
  }
};

const settle = (
  db: Database,
  recorder: ReturnType<typeof makeTurnRecorder>,
  turn: ThreadTurn,
  afterApply?: (db: Database) => void,
): ReadonlyArray<ServerPushEvent> => {
  const batch = recorder.prepareSettlement(COMPLETED_AT, "completed");
  const { assistantText, thinkingText } = recorder.output();
  return db.transaction(() => {
    const events = recorder.applySettlement(batch);
    afterApply?.(db);
    recordHarnessResult(
      db,
      THREAD,
      TURN,
      { turnTotals: { inputTokens: 10, outputTokens: 20 }, finalText: "FINAL REPORT" },
      { writeFinalReport: false },
    );
    persistSettledTurn(db, 0, turn, {
      status: "completed",
      finalMessage: assistantText,
      thinkingText,
      finalReport: "FINAL REPORT",
      completedAt: COMPLETED_AT,
      durationMs: 60_000,
      usage: { inputTokens: 10, outputTokens: 20 },
      finalizedUsage: { inputTokens: 10, outputTokens: 20 },
      costUsd: 0.25,
    });
    recorder.commitSettlement(batch);
    return events;
  })();
};

const countWrites = (db: Database, table: "turns" | "threads"): number =>
  db
    .query<{ readonly n: number }, []>(
      `SELECT COUNT(*) AS n FROM write_log WHERE target = '${table}'`,
    )
    .get()?.n ?? 0;

const installWriteLog = (db: Database): void => {
  db.run("CREATE TABLE write_log (target TEXT)");
  db.run(
    "CREATE TRIGGER log_turn_write AFTER UPDATE ON turns BEGIN INSERT INTO write_log VALUES ('turns'); END",
  );
  db.run(
    "CREATE TRIGGER log_thread_write AFTER UPDATE ON threads BEGIN INSERT INTO write_log VALUES ('threads'); END",
  );
};

describe("turn settlement writes", () => {
  it("writes the turn text only in the final outcome update and skips the usage interim write", () => {
    const db = memoryDb();
    const { turn, recorder, cleanup } = setup(db);
    try {
      toolBurst(recorder, 50);
      recorder.handleEvent({
        kind: "usage",
        usage: { inputTokens: 10, outputTokens: 20 },
        turnTotals: { inputTokens: 10, outputTokens: 20 },
      });
      installWriteLog(db);

      settle(db, recorder, turn, (txDb) => {
        const interim = readTurnById(txDb, TURN, MODEL_SELECTION);
        expect(interim?.assistantMessage).toBe("");
        expect(interim?.thinkingText).toBe("");
        expect(
          txDb
            .query<{ readonly usage_json: string | null }, [string]>(
              "SELECT usage_json FROM turns WHERE id = ?",
            )
            .get(TURN)?.usage_json,
        ).toBeNull();
      });

      expect(countWrites(db, "turns")).toBe(3);
      expect(countWrites(db, "threads")).toBe(1);
      const settled = readTurnById(db, TURN, MODEL_SELECTION);
      expect(settled?.assistantMessage).toBe(recorder.output().assistantText);
      expect(settled?.status).toBe("completed");
      expect(settled?.costUsd).toBe(0.25);
      expect(
        db
          .query<{ readonly final_report: string | null }, [string]>(
            "SELECT final_report FROM turns WHERE id = ?",
          )
          .get(TURN)?.final_report,
      ).toBe("FINAL REPORT");
    } finally {
      cleanup();
    }
  });

  it("keeps a 50-tool settlement's WAL growth small", () => {
    const { db, path } = fileDb();
    const { turn, recorder, cleanup } = setup(db);
    try {
      toolBurst(recorder, 50);
      recorder.handleEvent({
        kind: "usage",
        usage: { inputTokens: 10, outputTokens: 20 },
        turnTotals: { inputTokens: 10, outputTokens: 20 },
      });
      const walBefore = NodeFS.statSync(`${path}-wal`).size;

      settle(db, recorder, turn);

      const walGrowth = NodeFS.statSync(`${path}-wal`).size - walBefore;
      expect(walGrowth).toBeLessThan(96 * 1024);
    } finally {
      cleanup();
      removeDir(NodePath.dirname(path));
    }
  });

  it("skips the provider session write when the session id is already stored", () => {
    const db = memoryDb();
    const { bus, recorder, cleanup } = setup(db);
    try {
      installWriteLog(db);
      recorder.handleEvent({ kind: "session", providerSessionId: "session-1" });
      recorder.handleEvent({ kind: "session", providerSessionId: "session-1" });
      expect(countWrites(db, "threads")).toBe(1);
      expect(bus.published.filter((event) => event.kind === "thread.upserted")).toHaveLength(1);

      recorder.handleEvent({ kind: "session", providerSessionId: "session-2" });
      expect(countWrites(db, "threads")).toBe(2);
      expect(bus.published.filter((event) => event.kind === "thread.upserted")).toHaveLength(2);
    } finally {
      cleanup();
    }
  });
});
