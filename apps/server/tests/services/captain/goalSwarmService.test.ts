import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";
import type { ProposeSwarmRequest, ServerPushEvent } from "@scuttle/contracts";
import { ProviderId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { applyScuttleMigrations } from "../../../src/persistence/migrations.ts";
import { SqliteDatabase } from "../../../src/persistence/Sqlite.ts";
import * as EventBus from "../../../src/services/EventBus.ts";
import { GoalSwarmService, layer } from "../../../src/services/captain/GoalSwarmService.ts";

const captain = ThreadId.make("captain");
const crew = ThreadId.make("crew");
const other = ThreadId.make("other");
const model = { providerId: ProviderId.make("local"), providerKind: "codex", model: "m1" } as const;
const plan: ProposeSwarmRequest = {
  pattern: "sweep",
  title: "Routes",
  brief: "Migrate routes",
  plannedWorkers: 7,
  maxBudgetUsd: 15,
  maxTurnsPerWorker: 10,
  models: [model],
};
const limits = { maxBudgetUsd: 10, maxTurns: null, maxConcurrentCrew: 4, allowedModels: [model] };
const run = Effect.runSync;
const databases: Database[] = [];
afterEach(() => {
  for (const db of databases.splice(0)) db.close();
});
function setup() {
  const db = new Database(":memory:");
  databases.push(db);
  db.run("PRAGMA foreign_keys = ON");
  applyScuttleMigrations(db);
  db.run(`INSERT INTO projects (id,name,path,is_git_repo,default_branch,created_at,updated_at)
    VALUES ('p','p','/tmp/p',0,'main','now','now')`);
  for (const id of [captain, crew, other]) {
    db.query(`INSERT INTO threads (id,project_id,project_name,title,runtime,branch,cwd,
      provider_id,provider_kind,model,status_json,created_at,updated_at,captain_thread_id)
      VALUES (?, 'p','p','Thread','local','main','/tmp/p','local','codex','m1',
      '{"kind":"idle"}','now','now',?)`).run(id, id === crew ? captain : null);
  }
  db.query(`INSERT INTO thread_captains (thread_id,name,avatar_json,drive_path,limits_json,created_at,updated_at)
    VALUES (?, 'Captain','{}','captain',?,'now','now')`).run(captain, JSON.stringify(limits));
  const bus = run(EventBus.EventBus.pipe(Effect.provide(EventBus.layer)));
  const events: ServerPushEvent[] = [];
  bus.subscribe((event) => events.push(event));
  const service = run(
    GoalSwarmService.pipe(
      Effect.provide(layer),
      Effect.provideService(SqliteDatabase, { db, ping: () => Effect.succeed(true) }),
      Effect.provideService(EventBus.EventBus, bus),
    ),
  );
  const ask = () => db.query("SELECT * FROM thread_asks").get();
  return { db, service, events, ask };
}

test("orders metric history and achieves inclusive targets in both directions", () => {
  const { service: s, events } = setup();
  for (const direction of ["higher", "lower"] as const) {
    const goal = run(
      s.createGoal(captain, {
        key: direction,
        title: "Latency",
        kind: "metric",
        direction,
        unit: "ms",
        targetValue: 1,
      }),
    );
    run(s.updateGoal(goal.id, { title: "API", targetValue: 0 }));
    const first = direction === "lower" ? 1 : -1;
    expect(run(s.recordGoalPoint(goal.id, { value: first })).status).toBe("active");
    const achieved = run(
      s.recordGoalPoint(goal.id, { value: 0, label: "new", commitSha: "abc", threadId: crew }),
    );
    expect(achieved).toMatchObject({ title: "API", currentValue: 0, status: "achieved" });
    const result = run(s.getGoalWithPoints(goal.id));
    expect(result.goal).toEqual(achieved);
    expect(result.points.map((point) => point.value)).toEqual([first, 0]);
    expect(result.points[1]).toMatchObject({ label: "new", commitSha: "abc", threadId: crew });
  }
  expect(run(s.listGoals(captain))).toHaveLength(2);
  expect(run(s.listGoals(other))).toEqual([]);
  expect(events).toEqual(Array(8).fill({ kind: "goals.changed", threadId: captain }));
});

test("tracks outcome checklist completion and rejects mismatched operations", () => {
  const { service: s } = setup();
  const { id } = run(s.createGoal(captain, { key: "ship", kind: "outcome", title: "Ship" }));
  run(
    s.updateGoal(id, {
      criteria: ["code", "test"].map((label) => ({ id: label, label, done: false })),
    }),
  );
  expect(() => run(s.toggleGoalCriterion(id, "missing"))).toThrow();
  expect(() => run(s.recordGoalPoint(id, { value: 1 }))).toThrow();
  expect(run(s.toggleGoalCriterion(id, "code")).status).toBe("active");
  expect(run(s.toggleGoalCriterion(id, "test")).status).toBe("achieved");
  expect(run(s.toggleGoalCriterion(id, "test")).status).toBe("active");
  expect(run(s.updateGoal(id, { status: "paused" })).status).toBe("paused");
});

test("requires one pending budget decision and attaches only approved crew", () => {
  const { service: s, events, ask } = setup();
  const swarm = run(s.proposeSwarm(captain, plan));
  expect(swarm).toMatchObject({
    plannedWorkers: 4,
    maxBudgetUsd: 10,
    status: "proposed",
    crewThreadIds: [],
  });
  expect(ask()).toMatchObject({
    id: swarm.proposalAskId,
    kind: "budget_proposal",
    status: "pending",
    recommended_option_id: "approve",
    allow_free_text: 0,
    metadata_json: JSON.stringify({ swarmId: swarm.id }),
    summary_bullets_json: JSON.stringify([
      "sweep · 4 workers",
      "m1",
      "$10 cap · 10 turns per worker",
    ]),
    options_json: JSON.stringify([
      { id: "approve", label: "Approve & launch", recommended: true },
      { id: "half_workers", label: "Run with half crew" },
      { id: "cancel", label: "Cancel" },
    ]),
  });
  expect(() => run(s.updateSwarmStatus(swarm.id, "running"))).toThrow();
  expect(() => run(s.attachCrewThreads(swarm.id, [crew]))).toThrow();
  expect(run(s.resolveSwarmProposal(swarm.id, "half_workers"))).toMatchObject({
    workersToSpawn: 2,
    swarm: { plannedWorkers: 2, status: "running" },
  });
  expect(() => run(s.resolveSwarmProposal(swarm.id, "approve"))).toThrow();
  expect(ask()).toMatchObject({ status: "answered", selected_option_id: "half_workers" });
  expect(events.map((event) => event.kind)).toEqual([
    "swarms.changed",
    "thread.asks.changed",
    "swarms.changed",
    "thread.asks.changed",
  ]);
  expect(() => run(s.attachCrewThreads(swarm.id, [other]))).toThrow();
  expect(run(s.attachCrewThreads(swarm.id, [crew])).crewThreadIds).toEqual([crew]);
  run(s.updateSwarmStatus(swarm.id, "paused"));
  run(s.updateSwarmStatus(swarm.id, "running"));
  const completed = run(s.updateSwarmStatus(swarm.id, "completed"));
  expect(run(s.listSwarms(captain))).toEqual([completed]);
  expect(run(s.listSwarms(other))).toEqual([]);
});

test("rejects unlisted models and rechecks limits before approval", () => {
  const { service: s, db, ask, events } = setup();
  for (const models of [
    [],
    [{ ...model, model: "m2" }],
    [{ ...model, providerId: ProviderId.make("other") }],
  ]) {
    expect(() => run(s.proposeSwarm(captain, { ...plan, models }))).toThrow();
  }
  const goal = run(s.createGoal(other, { key: "test", title: "Test", kind: "outcome" }));
  expect(() => run(s.proposeSwarm(captain, { ...plan, goalId: goal.id }))).toThrow();
  expect(ask()).toBeNull();
  expect(events).toHaveLength(1);
  const swarm = run(s.proposeSwarm(captain, { ...plan, maxBudgetUsd: null }));
  expect(swarm.maxBudgetUsd).toBe(10);
  db.query("UPDATE thread_captains SET limits_json=?").run(
    JSON.stringify({ ...limits, maxBudgetUsd: 0 }),
  );
  expect(() => run(s.resolveSwarmProposal(swarm.id, "approve"))).toThrow();
  expect(ask()).toMatchObject({ status: "pending" });
  expect(run(s.resolveSwarmProposal(swarm.id, "cancel"))).toMatchObject({
    workersToSpawn: 0,
    swarm: { status: "canceled" },
  });
  expect(ask()).toMatchObject({ status: "dismissed" });
  expect(() => run(s.updateSwarmStatus(swarm.id, "running"))).toThrow();
});

test("returns the full approved count and rejects stale asks", () => {
  const { service: s, db } = setup();
  const first = run(s.proposeSwarm(captain, plan));
  expect(run(s.resolveSwarmProposal(first.id, "approve")).workersToSpawn).toBe(4);
  const second = run(s.proposeSwarm(captain, plan));
  db.run("UPDATE thread_asks SET status='dismissed' WHERE status='pending'");
  expect(() => run(s.resolveSwarmProposal(second.id, "approve"))).toThrow();
  expect(run(s.listSwarms(captain))[1]).toEqual(second);
});

test("rolls back the ask and publishes nothing when the swarm insert fails", () => {
  const { service: s, db, events, ask } = setup();
  db.run(
    "CREATE TRIGGER fail BEFORE INSERT ON captain_swarms BEGIN SELECT RAISE(ABORT,'failed'); END",
  );
  expect(() => run(s.proposeSwarm(captain, plan))).toThrow();
  expect(ask()).toBeNull();
  expect(events).toEqual([]);
});

test("clamps edited limits to the current captain limits and preserves omitted fields", () => {
  const { service: s, db } = setup();
  const first = run(s.proposeSwarm(captain, plan));
  db.query("UPDATE thread_captains SET limits_json=?").run(
    JSON.stringify({ ...limits, maxTurns: 3 }),
  );
  const result = run(
    s.resolveSwarmProposal(first.id, "approve", {
      plannedWorkers: 8,
      maxBudgetUsd: null,
      maxTurnsPerWorker: 6,
    }),
  );
  expect(result.swarm).toMatchObject({ plannedWorkers: 4, maxBudgetUsd: 10, maxTurnsPerWorker: 3 });
  expect(run(s.listSwarms(captain))).toEqual([result.swarm]);
  const second = run(s.proposeSwarm(captain, plan));
  expect(
    run(s.resolveSwarmProposal(second.id, "approve", { maxBudgetUsd: 0 })).swarm,
  ).toMatchObject({ plannedWorkers: 4, maxBudgetUsd: 0, maxTurnsPerWorker: 3 });
});
