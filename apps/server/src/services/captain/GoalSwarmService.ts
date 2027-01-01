import {
  CaptainGoal,
  CaptainLimits,
  CaptainSwarm,
  GoalMetricPoint,
  ProposeSwarmRequest,
  CreateGoalRequest,
  RecordGoalPointRequest,
  UpdateGoalRequest,
  type SwarmStatus,
} from "@scuttle/contracts";
import { GoalId, GoalPointId, SwarmId, ThreadAskId, ThreadId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { SqliteDatabase } from "../../persistence/Sqlite.ts";
import { EventBus } from "../EventBus.ts";
import { formatSwarmProposalBullets } from "./captainSlashCommands.ts";

export class GoalSwarmError extends Schema.TaggedError<GoalSwarmError>()("GoalSwarmError", {
  detail: Schema.String,
}) {
  override get message() {
    return this.detail;
  }
}

const goalSelect = `SELECT id, thread_id AS threadId, key, title, kind, metric_name AS metricName,
  unit, direction, target_value AS targetValue, current_value AS currentValue,
  criteria_json AS criteria, status, created_at AS createdAt, updated_at AS updatedAt FROM captain_goals`;
const swarmSelect = `SELECT id, captain_thread_id AS captainThreadId, goal_id AS goalId,
  pattern, title, brief, planned_workers AS plannedWorkers, max_budget_usd AS maxBudgetUsd,
  max_turns_per_worker AS maxTurnsPerWorker, models_json AS models, proposal_ask_id AS proposalAskId,
  status, crew_thread_ids_json AS crewThreadIds, created_at AS createdAt, updated_at AS updatedAt
  FROM captain_swarms`;
const decodeGoal = Schema.decodeUnknownSync(
  Schema.Struct({
    ...CaptainGoal.fields,
    criteria: Schema.fromJsonString(CaptainGoal.fields.criteria),
  }),
);
const decodeSwarm = Schema.decodeUnknownSync(
  Schema.Struct({
    ...CaptainSwarm.fields,
    models: Schema.fromJsonString(CaptainSwarm.fields.models),
    crewThreadIds: Schema.fromJsonString(CaptainSwarm.fields.crewThreadIds),
  }),
);
const decodePoint = Schema.decodeUnknownSync(GoalMetricPoint);
const decodeLimits = Schema.decodeUnknownSync(Schema.fromJsonString(CaptainLimits));
const now = () => new Date().toISOString();
const options = [
  { id: "approve", label: "Approve & launch", recommended: true },
  { id: "half_workers", label: "Run with half crew" },
  { id: "cancel", label: "Cancel" },
] as const;
type Decision = (typeof options)[number]["id"];

export const SwarmOverrides = Schema.Struct({
  plannedWorkers: Schema.optionalKey(ProposeSwarmRequest.fields.plannedWorkers),
  maxBudgetUsd: Schema.optionalKey(ProposeSwarmRequest.fields.maxBudgetUsd),
  maxTurnsPerWorker: Schema.optionalKey(ProposeSwarmRequest.fields.maxTurnsPerWorker),
});

const make = Effect.gen(function* () {
  const { db } = yield* SqliteDatabase;
  const bus = yield* EventBus;
  const run = <A>(operation: () => A) =>
    Effect.try({
      try: operation,
      catch: (error) =>
        new GoalSwarmError({ detail: error instanceof Error ? error.message : String(error) }),
    });
  const readGoal = (id: GoalId) => {
    const row = db.query(goalSelect + " WHERE id = ?").get(id);
    if (!row) throw new Error("Goal not found");
    return decodeGoal(row);
  };
  const readSwarm = (id: SwarmId) => {
    const row = db.query(swarmSelect + " WHERE id = ?").get(id);
    if (!row) throw new Error("Swarm not found");
    return decodeSwarm(row);
  };
  const writeGoal = (operation: () => GoalId) =>
    run(() => {
      const goal = db.transaction(() => readGoal(operation())).immediate();
      bus.publishSync({ kind: "goals.changed", threadId: goal.threadId });
      return goal;
    });
  const createGoal = Effect.fn("GoalSwarmService.createGoal")(
    (threadId: ThreadId, request: CreateGoalRequest) =>
      writeGoal(() => {
        const input = Schema.decodeUnknownSync(CreateGoalRequest)(request);
        const id = GoalId.make(crypto.randomUUID());
        const time = now();
        db.query(`INSERT INTO captain_goals (id, thread_id, key, title, kind, metric_name, unit,
        direction, target_value, criteria_json, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
          id,
          threadId,
          input.key,
          input.title,
          input.kind,
          input.metricName ?? null,
          input.unit ?? null,
          input.direction ?? null,
          input.targetValue ?? null,
          JSON.stringify(input.criteria ?? []),
          time,
          time,
        );
        return id;
      }),
  );
  const listGoals = Effect.fn("GoalSwarmService.listGoals")((threadId: ThreadId) =>
    run(() =>
      db
        .query(goalSelect + " WHERE thread_id = ? ORDER BY rowid")
        .all(threadId)
        .map((row) => decodeGoal(row)),
    ),
  );
  const getGoalWithPoints = Effect.fn("GoalSwarmService.getGoalWithPoints")((id: GoalId) =>
    run(() => ({
      goal: readGoal(id),
      points: db
        .query(`SELECT id, goal_id AS goalId, value, label, commit_sha AS commitSha,
        thread_id AS threadId, recorded_at AS recordedAt FROM captain_goal_points
        WHERE goal_id = ? ORDER BY recorded_at, rowid`)
        .all(id)
        .map((row) => decodePoint(row)),
    })),
  );
  const saveGoal = (goal: CaptainGoal) => {
    db.query(`UPDATE captain_goals SET title = ?, metric_name = ?, unit = ?, direction = ?,
      target_value = ?, current_value = ?, criteria_json = ?, status = ?, updated_at = ? WHERE id = ?`).run(
      goal.title,
      goal.metricName,
      goal.unit,
      goal.direction,
      goal.targetValue,
      goal.currentValue,
      JSON.stringify(goal.criteria),
      goal.status,
      now(),
      goal.id,
    );
    return goal.id;
  };
  const updateGoal = Effect.fn("GoalSwarmService.updateGoal")(
    (id: GoalId, patch: UpdateGoalRequest) =>
      writeGoal(() =>
        saveGoal({ ...readGoal(id), ...Schema.decodeUnknownSync(UpdateGoalRequest)(patch) }),
      ),
  );
  const recordGoalPoint = Effect.fn("GoalSwarmService.recordGoalPoint")(
    (id: GoalId, request: RecordGoalPointRequest) =>
      writeGoal(() => {
        const goal = readGoal(id);
        if (goal.kind !== "metric") throw new Error("Expected a metric goal");
        const input = Schema.decodeUnknownSync(RecordGoalPointRequest)(request);
        const { value } = input;
        db.query(`INSERT INTO captain_goal_points
        (id, goal_id, value, label, commit_sha, thread_id, recorded_at) VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
          GoalPointId.make(crypto.randomUUID()),
          id,
          value,
          input.label ?? null,
          input.commitSha ?? null,
          input.threadId ?? null,
          now(),
        );
        const met =
          goal.targetValue !== null &&
          ((goal.direction === "higher" && value >= goal.targetValue) ||
            (goal.direction === "lower" && value <= goal.targetValue));
        return saveGoal({ ...goal, currentValue: value, status: met ? "achieved" : goal.status });
      }),
  );
  const toggleGoalCriterion = Effect.fn("GoalSwarmService.toggleGoalCriterion")(
    (id: GoalId, criterionId: string) =>
      writeGoal(() => {
        const goal = readGoal(id);
        if (goal.kind !== "outcome" || !goal.criteria.some((item) => item.id === criterionId)) {
          throw new Error("Goal criterion not found");
        }
        const criteria = goal.criteria.map((item) =>
          item.id === criterionId ? { ...item, done: !item.done } : item,
        );
        const incomplete = goal.status === "achieved" ? "active" : goal.status;
        return saveGoal({
          ...goal,
          criteria,
          status: criteria.every((item) => item.done) ? "achieved" : incomplete,
        });
      }),
  );

  const constrain = (threadId: ThreadId, input: ProposeSwarmRequest) => {
    const row = db
      .query<{ limits_json: string }, [string]>(
        "SELECT limits_json FROM thread_captains WHERE thread_id = ?",
      )
      .get(threadId);
    if (!row) return input;
    const { allowedModels, maxBudgetUsd, maxConcurrentCrew, maxTurns } = decodeLimits(
      row.limits_json,
    );
    if (!maxConcurrentCrew || maxTurns === 0) throw new Error("Crew disabled");
    if (
      allowedModels.length &&
      (!input.models.length ||
        input.models.some(
          (model) =>
            !allowedModels.some(
              (allowed) =>
                allowed.providerId === model.providerId &&
                allowed.providerKind === model.providerKind &&
                allowed.model === model.model,
            ),
        ))
    ) {
      throw new Error("Choose an allowed model");
    }
    return {
      ...input,
      plannedWorkers: Math.min(input.plannedWorkers, maxConcurrentCrew),
      maxTurnsPerWorker:
        maxTurns === null
          ? input.maxTurnsPerWorker
          : Math.min(input.maxTurnsPerWorker ?? maxTurns, maxTurns),
      maxBudgetUsd:
        maxBudgetUsd === null
          ? input.maxBudgetUsd
          : Math.min(input.maxBudgetUsd ?? maxBudgetUsd, maxBudgetUsd),
    };
  };
  const writeSwarm = (operation: () => SwarmId, askChanged = false) =>
    run(() => {
      const swarm = db.transaction(() => readSwarm(operation())).immediate();
      const threadId = swarm.captainThreadId;
      bus.publishSync({ kind: "swarms.changed", threadId });
      if (askChanged) bus.publishSync({ kind: "thread.asks.changed", threadId });
      return swarm;
    });
  const proposeSwarm = Effect.fn("GoalSwarmService.proposeSwarm")(
    (threadId: ThreadId, input: ProposeSwarmRequest) =>
      writeSwarm(() => {
        const plan = constrain(threadId, Schema.decodeUnknownSync(ProposeSwarmRequest)(input));
        if (plan.goalId && readGoal(plan.goalId).threadId !== threadId)
          throw new Error("Goal belongs to another thread");
        const id = SwarmId.make(crypto.randomUUID());
        const askId = ThreadAskId.make(crypto.randomUUID());
        const time = now();
        db.query(`INSERT INTO thread_asks (id, thread_id, kind, title, summary_bullets_json,
        recommended_option_id, options_json, allow_free_text, status, metadata_json, created_at)
        VALUES (?, ?, 'budget_proposal', ?, ?, 'approve', ?, 0, 'pending', ?, ?)`).run(
          askId,
          threadId,
          plan.title,
          JSON.stringify(formatSwarmProposalBullets(plan)),
          JSON.stringify(options),
          JSON.stringify({ swarmId: id }),
          time,
        );
        db.query(`INSERT INTO captain_swarms (id, captain_thread_id, goal_id, pattern, title, brief,
        planned_workers, max_budget_usd, max_turns_per_worker, models_json, proposal_ask_id,
        status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'proposed', ?, ?)`).run(
          id,
          threadId,
          plan.goalId ?? null,
          plan.pattern,
          plan.title,
          plan.brief,
          plan.plannedWorkers,
          plan.maxBudgetUsd,
          plan.maxTurnsPerWorker,
          JSON.stringify(plan.models),
          askId,
          time,
          time,
        );
        return id;
      }, true),
  );
  const attachCrew = (id: SwarmId, ids: readonly ThreadId[]) => {
    const swarm = readSwarm(id);
    if (swarm.status !== "running") throw new Error("Swarm is not running");
    const crew = [...new Set([...swarm.crewThreadIds, ...ids])];
    if (crew.length > swarm.plannedWorkers) throw new Error("Crew exceeds approved size");
    const owned = db.query("SELECT 1 FROM threads WHERE id = ? AND captain_thread_id = ?");
    if (ids.some((thread) => !owned.get(thread, swarm.captainThreadId)))
      throw new Error("Invalid crew thread");
    db.query("UPDATE captain_swarms SET crew_thread_ids_json = ?, updated_at = ? WHERE id = ?").run(
      JSON.stringify(crew),
      now(),
      id,
    );
    return id;
  };
  const attachCrewThreads = Effect.fn("GoalSwarmService.attachCrewThreads")(
    (id: SwarmId, ids: readonly ThreadId[]) => writeSwarm(() => attachCrew(id, ids)),
  );
  const createCrew = (plan: CaptainSwarm, count: number, time: string) => {
    const insert = db.query(`INSERT INTO threads (id, title, project_id, project_name, runtime,
      branch, cwd, worktree_path, provider_id, provider_kind, model, effort, runtime_mode,
      interaction_mode, status_json, created_at, updated_at, captain_thread_id)
      SELECT ?, ?, project_id, project_name, runtime, branch, cwd, worktree_path, provider_id,
      provider_kind, model, effort, runtime_mode, interaction_mode, '{"kind":"idle"}', ?, ?, id
      FROM threads WHERE id = ? AND EXISTS (SELECT 1 FROM thread_captains WHERE thread_id = threads.id)`);
    const ids: ThreadId[] = [];
    for (let i = 1; i <= count; i++) {
      const id = ThreadId.make(crypto.randomUUID());
      if (!insert.run(id, `${plan.title} · ${i}`, time, time, plan.captainThreadId).changes)
        throw new Error("Captain not found");
      ids.push(id);
    }
    attachCrew(plan.id, ids);
  };
  const resolveSwarmProposal = Effect.fn("GoalSwarmService.resolveSwarmProposal")(function* (
    id: SwarmId,
    decision: Decision,
    overrides?: typeof SwarmOverrides.Type,
    launchCrew = false,
  ) {
    const swarm = yield* writeSwarm(() => {
      const plan = readSwarm(id);
      if (!options.some((option) => option.id === decision)) throw new Error("Unknown decision");
      if (plan.status !== "proposed" || !plan.proposalAskId) throw new Error("No pending proposal");
      const cancel = decision === "cancel";
      const edited = { ...plan, ...Schema.decodeUnknownSync(SwarmOverrides)(overrides ?? {}) };
      const requested =
        decision === "half_workers"
          ? { ...edited, plannedWorkers: Math.max(1, Math.floor(edited.plannedWorkers / 2)) }
          : edited;
      const approved = cancel ? plan : constrain(plan.captainThreadId, requested);
      if (
        !cancel &&
        !overrides &&
        (approved.plannedWorkers !== requested.plannedWorkers ||
          approved.maxBudgetUsd !== requested.maxBudgetUsd ||
          approved.maxTurnsPerWorker !== requested.maxTurnsPerWorker)
      )
        throw new Error("Proposal exceeds current limits");
      const time = now();
      const result = db
        .query(`UPDATE thread_asks SET status = ?, selected_option_id = ?, resolved_at = ?
        WHERE id = ? AND thread_id = ? AND kind = 'budget_proposal' AND status = 'pending'`)
        .run(
          cancel ? "dismissed" : "answered",
          decision,
          time,
          plan.proposalAskId,
          plan.captainThreadId,
        );
      if (!result.changes) throw new Error("No pending budget ask");
      db.query(
        `UPDATE captain_swarms SET status = ?, planned_workers = ?, max_budget_usd = ?,
          max_turns_per_worker = ?, updated_at = ? WHERE id = ?`,
      ).run(
        cancel ? "canceled" : "running",
        approved.plannedWorkers,
        approved.maxBudgetUsd,
        approved.maxTurnsPerWorker,
        time,
        id,
      );
      if (launchCrew && !cancel) createCrew(plan, approved.plannedWorkers, time);
      return id;
    }, true);
    if (swarm.crewThreadIds.length)
      bus.publishSync({ kind: "thread.captain.changed", threadId: swarm.captainThreadId });
    return { swarm, workersToSpawn: swarm.status === "running" ? swarm.plannedWorkers : 0 };
  });
  const updateSwarmStatus = Effect.fn("GoalSwarmService.updateSwarmStatus")(
    (id: SwarmId, status: SwarmStatus) =>
      writeSwarm(() => {
        const current = readSwarm(id).status;
        if (status === "proposed" || (current !== "running" && current !== "paused")) {
          throw new Error("Invalid swarm transition");
        }
        db.query("UPDATE captain_swarms SET status = ?, updated_at = ? WHERE id = ?").run(
          status,
          now(),
          id,
        );
        return id;
      }),
  );
  const listSwarms = Effect.fn("GoalSwarmService.listSwarms")((threadId: ThreadId) =>
    run(() =>
      db
        .query(swarmSelect + " WHERE captain_thread_id = ? ORDER BY rowid")
        .all(threadId)
        .map((row) => decodeSwarm(row)),
    ),
  );
  return {
    createGoal,
    listGoals,
    getGoalWithPoints,
    updateGoal,
    recordGoalPoint,
    toggleGoalCriterion,
    proposeSwarm,
    resolveSwarmProposal,
    attachCrewThreads,
    updateSwarmStatus,
    listSwarms,
  };
});

export class GoalSwarmService extends Context.Service<
  GoalSwarmService,
  Effect.Success<typeof make>
>()("scuttle/server/GoalSwarmService") {}
export const layer = Layer.effect(GoalSwarmService, make);
