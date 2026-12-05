import { ActivityId, ApprovalId, ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { ActivityKind } from "./thread.ts";

export const LIVE_OUTPUT_TAIL_LINES = 3;

export const LiveOutput = Schema.Struct({
  lines: Schema.Number,
  tail: Schema.Array(Schema.String),
  lastOutputAt: Schema.String,
});
export type LiveOutput = typeof LiveOutput.Type;

const LiveThinking = Schema.Struct({
  kind: Schema.Literals(["thinking"]),
  since: Schema.String,
});

const LiveWriting = Schema.Struct({
  kind: Schema.Literals(["writing"]),
  since: Schema.String,
});

const LiveTool = Schema.Struct({
  kind: Schema.Literals(["tool"]),
  since: Schema.String,
  activityId: ActivityId,
  activityKind: ActivityKind,
  phrase: Schema.String,
  note: Schema.optionalKey(Schema.String),
  output: Schema.optionalKey(LiveOutput),
});

const LiveBlocked = Schema.Struct({
  kind: Schema.Literals(["blocked"]),
  since: Schema.String,
  approvalId: ApprovalId,
  approvalKind: Schema.Literals(["permission", "question"]),
  phrase: Schema.String,
  paused: Schema.optionalKey(LiveTool),
});

const LiveSettled = Schema.Struct({
  kind: Schema.Literals(["settled"]),
  since: Schema.String,
  outcome: Schema.Literals(["done", "failed", "stopped"]),
  workedMs: Schema.Number,
});

export const LiveActivity = Schema.Union([
  LiveThinking,
  LiveWriting,
  LiveTool,
  LiveBlocked,
  LiveSettled,
]);
export type LiveActivity = typeof LiveActivity.Type;

export const ThreadLive = Schema.Struct({
  threadId: ThreadId,
  turnStartedAt: Schema.String,
  roundStartedAt: Schema.String,
  activity: LiveActivity,
});
export type ThreadLive = typeof ThreadLive.Type;

export const isLiveActive = (live: ThreadLive | undefined): live is ThreadLive =>
  live !== undefined && live.activity.kind !== "settled";
