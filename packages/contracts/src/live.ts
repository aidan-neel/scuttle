import { DriveScope } from "./drive.ts";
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

export const CompactionReason = Schema.Literals(["manual", "budget", "overflow"]);
export type CompactionReason = typeof CompactionReason.Type;

export const CompactionStage = Schema.Literals([
  "flushing-memories",
  "summarizing",
  "rolling-over",
]);
export type CompactionStage = typeof CompactionStage.Type;

const LiveCompacting = Schema.Struct({
  kind: Schema.Literals(["compacting"]),
  since: Schema.String,
  reason: CompactionReason,
  stage: CompactionStage,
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
  LiveCompacting,
  LiveSettled,
]);
export type LiveActivity = typeof LiveActivity.Type;

export const ThreadCompactionState = Schema.Union([
  Schema.Struct({
    kind: Schema.Literals(["running"]),
    since: Schema.String,
    reason: CompactionReason,
    stage: CompactionStage,
  }),
  Schema.Struct({
    kind: Schema.Literals(["finished"]),
  }),
]);
export type ThreadCompactionState = typeof ThreadCompactionState.Type;

export const ThreadCompactionEvent = Schema.Struct({
  kind: Schema.Literals(["thread.compaction"]),
  threadId: ThreadId,
  state: ThreadCompactionState,
});
export type ThreadCompactionEvent = typeof ThreadCompactionEvent.Type;

export const ThreadLive = Schema.Struct({
  threadId: ThreadId,
  turnStartedAt: Schema.String,
  roundStartedAt: Schema.String,
  activity: LiveActivity,
});
export type ThreadLive = typeof ThreadLive.Type;

export const isLiveActive = (live: ThreadLive | undefined): live is ThreadLive =>
  live !== undefined && live.activity.kind !== "settled";

export const WorkspaceChangedEvent = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("thread.asks.changed"), threadId: ThreadId }),
  Schema.Struct({ kind: Schema.Literal("thread.captain.changed"), threadId: ThreadId }),
  Schema.Struct({ kind: Schema.Literal("folders.changed") }),
  Schema.Struct({
    kind: Schema.Literal("drive.changed"),
    scope: DriveScope,
    scopeId: Schema.String,
    path: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({ kind: Schema.Literal("goals.changed"), threadId: ThreadId }),
  Schema.Struct({ kind: Schema.Literal("swarms.changed"), threadId: ThreadId }),
  Schema.Struct({ kind: Schema.Literal("subagents.changed"), threadId: ThreadId }),
]);
export type WorkspaceChangedEvent = typeof WorkspaceChangedEvent.Type;
