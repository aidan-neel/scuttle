import { describe, expect, it } from "bun:test";
import type { ThreadTurn, TurnStatus } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as ScheduledTaskService from "../../src/services/ScheduledTaskService.ts";
import { settleInterruptedRuns } from "../../src/services/schedule/runLifecycle.ts";
import { makeScheduleHarness } from "../support/scheduleHarness.ts";

const START = "2026-06-01T12:00:00.000Z";
const atSeconds = (seconds: number) => new Date(Date.parse(START) + seconds * 1000).toISOString();

const finishTurn = (turn: ThreadTurn, status: TurnStatus, completedAt: string, error?: string) =>
  Effect.gen(function* () {
    const { db } = yield* Sqlite.SqliteDatabase;
    db.query("UPDATE turns SET status = ?, completed_at = ?, error = ? WHERE id = ?").run(
      status,
      completedAt,
      error ?? null,
      turn.id,
    );
    yield* (yield* EventBus.EventBus).publish({
      kind: "turn.upserted",
      turn: { ...turn, status, completedAt, ...(error ? { error } : {}) },
    });
  });

describe("ScheduledTaskService run lifecycle", () => {
  it("keeps a run running after dispatch and completes it when its turn finishes", async () => {
    const h = makeScheduleHarness(new Date(START));

    await Effect.runPromise(
      Effect.gen(function* () {
        const thread = h.seedExistingThread((yield* Sqlite.SqliteDatabase).db);
        const svc = yield* ScheduledTaskService.ScheduledTaskService;
        const task = yield* svc.create({
          projectId: h.project.id,
          threadId: thread.id,
          name: "Thread ping",
          prompt: "Summarize diff",
          cronExpression: "0 * * * *",
        });

        const run = yield* svc.runNow(task.id);
        expect(run.status).toBe("running");
        expect(run.completedAt).toBeUndefined();
        expect(run.threadId).toBe(thread.id);
        expect((yield* svc.get(task.id)).lastStatus).toBe("running");

        const turn = h.startedTurns[0]!;
        yield* finishTurn({ ...turn, status: "running" }, "running", atSeconds(1));
        expect((yield* svc.listRuns(task.id))[0]?.status).toBe("running");

        yield* finishTurn(turn, "completed", atSeconds(4));
        const [settled] = yield* svc.listRuns(task.id);
        expect(settled?.status).toBe("completed");
        expect(settled?.completedAt).toBe(atSeconds(4));
        expect((yield* svc.get(task.id)).lastStatus).toBe("completed");
      }).pipe(Effect.provide(h.appLayer)),
    );
  });

  it("fails the run with the turn's error when the turn fails or is stopped", async () => {
    const h = makeScheduleHarness(new Date(START));

    await Effect.runPromise(
      Effect.gen(function* () {
        h.seedProjectRow((yield* Sqlite.SqliteDatabase).db);
        const svc = yield* ScheduledTaskService.ScheduledTaskService;
        const task = yield* svc.create({
          projectId: h.project.id,
          name: "Nightly",
          prompt: "Run checks",
          cronExpression: "@daily",
        });

        const failedRun = yield* svc.runNow(task.id);
        expect(failedRun.status).toBe("running");
        yield* finishTurn(h.startedTurns[0]!, "failed", atSeconds(2), "Rate limited.");
        const afterFail = (yield* svc.listRuns(task.id)).find((r) => r.id === failedRun.id);
        expect(afterFail?.status).toBe("failed");
        expect(afterFail?.error).toBe("Rate limited.");
        expect((yield* svc.get(task.id)).lastError).toBe("Rate limited.");

        h.setNow(new Date(atSeconds(10)));
        const stoppedRun = yield* svc.runNow(task.id);
        yield* finishTurn(h.startedTurns[1]!, "interrupted", atSeconds(12));
        const afterStop = (yield* svc.listRuns(task.id)).find((r) => r.id === stoppedRun.id);
        expect(afterStop?.status).toBe("failed");
        expect(afterStop?.error).toMatch(/stopped/i);
        expect(afterStop?.completedAt).toBe(atSeconds(12));
      }).pipe(Effect.provide(h.appLayer)),
    );
  });

  it("settles a run whose turn finished before the run recorded it", async () => {
    const h = makeScheduleHarness(new Date(START));

    await Effect.runPromise(
      Effect.gen(function* () {
        h.seedProjectRow((yield* Sqlite.SqliteDatabase).db);
        const svc = yield* ScheduledTaskService.ScheduledTaskService;
        const task = yield* svc.create({
          projectId: h.project.id,
          name: "Quick",
          prompt: "Say hi",
          cronExpression: "@daily",
        });

        h.finishTurnsOnStart("failed");
        const run = yield* svc.runNow(task.id);
        expect(run.status).toBe("failed");
        expect(run.error).toBe("Provider exited early.");
      }).pipe(Effect.provide(h.appLayer)),
    );
  });

  it("lets only the newest run set the task's last status", async () => {
    const h = makeScheduleHarness(new Date(START));

    await Effect.runPromise(
      Effect.gen(function* () {
        h.seedProjectRow((yield* Sqlite.SqliteDatabase).db);
        const svc = yield* ScheduledTaskService.ScheduledTaskService;
        const task = yield* svc.create({
          projectId: h.project.id,
          name: "Overlap",
          prompt: "Long job",
          cronExpression: "@hourly",
        });

        yield* svc.runNow(task.id);
        h.setNow(new Date(atSeconds(60)));
        yield* svc.runNow(task.id);

        yield* finishTurn(h.startedTurns[0]!, "completed", atSeconds(90));
        expect((yield* svc.get(task.id)).lastStatus).toBe("running");

        yield* finishTurn(h.startedTurns[1]!, "failed", atSeconds(95), "Boom.");
        const settled = yield* svc.get(task.id);
        expect(settled.lastStatus).toBe("failed");
        expect(settled.lastError).toBe("Boom.");
      }).pipe(Effect.provide(h.appLayer)),
    );
  });

  it("fails a running run when its thread is deleted", async () => {
    const h = makeScheduleHarness(new Date(START));

    await Effect.runPromise(
      Effect.gen(function* () {
        const { db } = yield* Sqlite.SqliteDatabase;
        h.seedProjectRow(db);
        const svc = yield* ScheduledTaskService.ScheduledTaskService;
        const task = yield* svc.create({
          projectId: h.project.id,
          name: "Doomed",
          prompt: "Work",
          cronExpression: "@daily",
        });

        const run = yield* svc.runNow(task.id);
        db.query("DELETE FROM threads WHERE id = ?").run(run.threadId!);
        yield* (yield* EventBus.EventBus).publish({
          kind: "thread.deleted",
          threadId: run.threadId!,
        });

        const [settled] = yield* svc.listRuns(task.id);
        expect(settled?.status).toBe("failed");
        expect(settled?.error).toMatch(/deleted/i);
      }).pipe(Effect.provide(h.appLayer)),
    );
  });

  it("settles runs a restart left running from their turn, or fails them", async () => {
    const h = makeScheduleHarness(new Date(START));

    await Effect.runPromise(
      Effect.gen(function* () {
        const { db } = yield* Sqlite.SqliteDatabase;
        h.seedProjectRow(db);
        const svc = yield* ScheduledTaskService.ScheduledTaskService;
        const task = yield* svc.create({
          projectId: h.project.id,
          name: "Restarted",
          prompt: "Work",
          cronExpression: "@daily",
        });

        const withTurn = yield* svc.runNow(task.id);
        db.query("UPDATE turns SET status = 'interrupted', completed_at = ?, error = ?").run(
          atSeconds(30),
          "Server restarted while running",
        );
        const withoutTurn = "run-without-turn";
        db.query(
          "INSERT INTO scheduled_task_runs (id, task_id, thread_id, status, error, started_at, completed_at) VALUES (?, ?, NULL, 'running', NULL, ?, NULL)",
        ).run(withoutTurn, task.id, atSeconds(-60));

        const settled = settleInterruptedRuns(db, atSeconds(40));
        expect(settled.map((entry): string => entry.run.id).toSorted()).toEqual(
          [withTurn.id, withoutTurn].toSorted(),
        );

        const runs = yield* svc.listRuns(task.id);
        const turnRun = runs.find((r) => r.id === withTurn.id);
        expect(turnRun?.status).toBe("failed");
        expect(turnRun?.error).toBe("Server restarted while running");
        expect(turnRun?.completedAt).toBe(atSeconds(30));
        const orphan = runs.find((r) => r.id === withoutTurn);
        expect(orphan?.status).toBe("failed");
        expect(orphan?.error).toMatch(/restarted/i);
        expect(orphan?.completedAt).toBe(atSeconds(40));
      }).pipe(Effect.provide(h.appLayer)),
    );
  });
});
