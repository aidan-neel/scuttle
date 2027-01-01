import { GoalId, GoalPointId, SwarmId, ThreadAskId, ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { ModelSelection } from "./provider.ts";

export const GoalKind = Schema.Literals(["metric", "outcome"]);
export type GoalKind = typeof GoalKind.Type;

export const GoalDirection = Schema.Literals(["higher", "lower"]);
export type GoalDirection = typeof GoalDirection.Type;

export const GoalStatus = Schema.Literals(["active", "achieved", "paused", "abandoned"]);
export type GoalStatus = typeof GoalStatus.Type;

const NullableText = Schema.NullOr(Schema.String);
const Criteria = Schema.Array(
  Schema.Struct({ id: Schema.NonEmptyString, label: Schema.NonEmptyString, done: Schema.Boolean }),
);
export const GoalMetricPoint = Schema.Struct({
  id: GoalPointId,
  goalId: GoalId,
  value: Schema.Finite,
  label: NullableText,
  commitSha: NullableText,
  threadId: Schema.NullOr(ThreadId),
  recordedAt: Schema.String,
});
export type GoalMetricPoint = typeof GoalMetricPoint.Type;

export const RecordGoalPointRequest = Schema.Struct({
  value: Schema.Finite,
  label: Schema.optionalKey(NullableText),
  commitSha: Schema.optionalKey(NullableText),
  threadId: Schema.optionalKey(Schema.NullOr(ThreadId)),
});
export type RecordGoalPointRequest = typeof RecordGoalPointRequest.Type;

export const CaptainGoal = Schema.Struct({
  id: GoalId,
  threadId: ThreadId,
  key: Schema.NonEmptyString,
  title: Schema.NonEmptyString,
  kind: GoalKind,
  metricName: NullableText,
  unit: NullableText,
  direction: Schema.NullOr(GoalDirection),
  targetValue: Schema.NullOr(Schema.Finite),
  currentValue: Schema.NullOr(Schema.Finite),
  criteria: Criteria,
  status: GoalStatus,
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type CaptainGoal = typeof CaptainGoal.Type;

const goalSettings = {
  metricName: Schema.optionalKey(NullableText),
  unit: Schema.optionalKey(NullableText),
  direction: Schema.optionalKey(Schema.NullOr(GoalDirection)),
  targetValue: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  criteria: Schema.optionalKey(Criteria),
};
export const CreateGoalRequest = Schema.Struct({
  ...goalSettings,
  key: Schema.NonEmptyString,
  title: Schema.NonEmptyString,
  kind: GoalKind,
});
export type CreateGoalRequest = typeof CreateGoalRequest.Type;

export const UpdateGoalRequest = Schema.Struct({
  ...goalSettings,
  title: Schema.optionalKey(Schema.NonEmptyString),
  status: Schema.optionalKey(GoalStatus),
});
export type UpdateGoalRequest = typeof UpdateGoalRequest.Type;

export const SwarmPattern = Schema.Literals(["hillclimb", "sweep", "build"]);
export type SwarmPattern = typeof SwarmPattern.Type;

export const SwarmStatus = Schema.Literals([
  "proposed",
  "running",
  "paused",
  "completed",
  "canceled",
  "failed",
]);
export type SwarmStatus = typeof SwarmStatus.Type;

const swarmFields = {
  pattern: SwarmPattern,
  title: Schema.NonEmptyString,
  brief: Schema.NonEmptyString,
  plannedWorkers: Schema.Int.check(Schema.isGreaterThan(0)),
  maxBudgetUsd: Schema.NullOr(Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))),
  maxTurnsPerWorker: Schema.NullOr(Schema.Int.check(Schema.isGreaterThan(0))),
  models: Schema.Array(ModelSelection),
};
export const CaptainSwarm = Schema.Struct({
  ...swarmFields,
  id: SwarmId,
  captainThreadId: ThreadId,
  goalId: Schema.NullOr(GoalId),
  proposalAskId: Schema.NullOr(ThreadAskId),
  status: SwarmStatus,
  crewThreadIds: Schema.Array(ThreadId),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type CaptainSwarm = typeof CaptainSwarm.Type;

export const ProposeSwarmRequest = Schema.Struct({
  ...swarmFields,
  goalId: Schema.optionalKey(Schema.NullOr(GoalId)),
});
export type ProposeSwarmRequest = typeof ProposeSwarmRequest.Type;
