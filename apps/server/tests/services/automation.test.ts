import { expect, it } from "bun:test";
import type { AgentIssue, Automation } from "@scuttle/contracts";
import { AgentId, AgentIssueId, ProviderId } from "@scuttle/shared/ids";
import { automationCron } from "@scuttle/shared/nextCronRun";
import * as Effect from "effect/Effect";
import { SqliteDatabase } from "../../src/persistence/Sqlite.ts";
import { ScheduledTaskService } from "../../src/services/ScheduledTaskService.ts";
import { EventBus } from "../../src/services/EventBus.ts";
import { insertAgent } from "../../src/services/agent/agentStore.ts";
import { insertIssue } from "../../src/services/agent/agentIssueStore.ts";
import { selectIssues } from "../../src/services/schedule/triage.ts";
import { checkAutomation } from "../../src/mcp/automationPolicy.ts";
import { makeScheduleHarness } from "../support/scheduleHarness.ts";
const agentId = AgentId.make("triage");
const model = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: "claude-opus-5-5",
} as const;
const automation: Automation = {
  agentId,
  start: 8,
  end: 21,
  cadence: { kind: "interval", hours: 6 },
  scuttle: { states: ["todo"], labels: ["bug"] },
  github: null,
  action: "triage",
  verification: ["tests"],
  workerModel: model,
  maxWorkers: 2,
};
const now = "2026-06-01T12:00:00.000Z";
const issue: AgentIssue = {
  agentId,
  id: AgentIssueId.make("bug"),
  key: "SCUT-1",
  title: "Broken",
  description: "",
  state: "todo",
  assignee: { kind: "unassigned" },
  labels: ["Bug"],
  priority: "normal",
  createdBy: "user",
  createdAt: now,
  updatedAt: now,
};

it("restricts custom cron and cadence to the active window", () => {
  expect(automationCron(automation)).toBe("0 8,14,20 * * *");
  expect(
    automationCron({ ...automation, cadence: { kind: "cron", expression: "15 6,9,22 * * 1" } }),
  ).toBe("15 9 * * 1");
  expect(() =>
    automationCron({ ...automation, cadence: { kind: "cron", expression: "@daily" } }),
  ).toThrow();
});

it("filters project issues by state, source, repository, open status and labels without double-counting imports", () => {
  const github = {
    host: "github.com",
    owner: "owner",
    repo: "project",
    number: 42,
    lastSyncedAt: now,
    remoteState: "open",
  } as const;
  const batch = selectIssues({ ...automation, github: { ...github, labels: ["bug"] } }, [
    issue,
    { ...issue, state: "done" },
    { ...issue, labels: [] },
    { ...issue, github },
    { ...issue, github, labels: [] },
    { ...issue, github: { ...github, repo: "other" } },
    { ...issue, github: { ...github, remoteState: "closed" } },
  ]);
  expect(batch.scanned).toBe(5);
  expect(batch.issues.map((i) => i.github?.number)).toEqual([undefined, 42]);
});

it("persists settings, catches up once in hours, records only owned reports, pauses and permits a manual run", async () => {
  const h = makeScheduleHarness();
  await Effect.runPromise(
    Effect.gen(function* () {
      const { db } = yield* SqliteDatabase;
      const thread = h.seedExistingThread(db);
      insertAgent(db, {
        id: agentId,
        kind: "lead",
        name: "Triageman",
        projectId: h.project.id,
        projectName: "Scuttle",
        projectPath: h.project.path,
        primaryThreadId: thread.id,
        runtime: "local",
        modelSelection: model,
        modelStack: {},
        instructionsMd: "",
        purpose: "",
        pinned: false,
        needsAttention: false,
        createdAt: now,
        updatedAt: now,
      });
      insertIssue(db, issue);
      const svc = yield* ScheduledTaskService;
      const task = yield* svc.create({
        projectId: h.project.id,
        threadId: thread.id,
        automation,
        name: "Triage",
        prompt: "Triage",
      });
      expect((yield* svc.get(task.id)).automation).toEqual(automation);
      expect(task.nextRunAt).toBe("2026-06-01T14:00:00.000Z");
      h.setNow(new Date("2026-06-03T03:00:00Z"));
      expect(yield* svc.tick()).toHaveLength(0);
      h.setNow(new Date("2026-06-03T09:00:00Z"));
      const [run] = yield* svc.tick();
      expect((yield* svc.get(task.id)).nextRunAt).toBe("2026-06-03T14:00:00.000Z");
      expect(yield* svc.tick()).toHaveLength(0);
      expect(h.dispatchedTurns[0]?.origin).toBe("system");
      expect(h.dispatchedTurns[0]?.input.prompt).toContain("Do not merge the PR");
      expect(run?.triage?.issues[0]?.key).toBe(issue.key);
      expect(() => checkAutomation(db, thread.id, "scuttle_pr_merge", {})).toThrow();
      expect(() =>
        checkAutomation(db, thread.id, "scuttle_issue_update", { issue: issue.id }),
      ).toThrow();
      const input = {
        runId: run!.id,
        issueId: issue.id,
        outcome: { kind: "skipped", reason: "Duplicate" },
      } as const;
      expect((yield* Effect.result(svc.report("other", input)))._tag).toBe("Failure");
      yield* svc.report(thread.id, input);
      const turn = h.startedTurns[0]!;
      db.query("UPDATE turns SET status='completed',cost_usd=1.25 WHERE id=?").run(turn.id);
      yield* (yield* EventBus).publish({
        kind: "turn.upserted",
        turn: { ...turn, status: "completed" },
      });
      const [finished] = yield* svc.listRuns(task.id);
      expect(finished?.triage?.issues[0]?.outcome).toEqual(input.outcome);
      expect(finished?.costUsd).toBe(1.25);
      yield* svc.update(task.id, { enabled: false });
      h.setNow(new Date("2026-06-04T09:00:00Z"));
      expect(yield* svc.tick()).toHaveLength(0);
      yield* svc.runNow(task.id);
      expect((yield* svc.get(task.id)).enabled).toBe(false);
      expect((yield* svc.update(task.id, { enabled: true })).nextRunAt).toBe(
        "2026-06-04T14:00:00.000Z",
      );
    }).pipe(Effect.provide(h.appLayer)),
  );
});
