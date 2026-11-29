import { ProjectId, PrWatchId, ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { ForgeKind } from "./git.ts";

export const PrWatchUntil = Schema.Literals(["checks", "merged"]);
export type PrWatchUntil = typeof PrWatchUntil.Type;

export const PrWatchStatus = Schema.Literals(["watching", "settled", "stopped", "error"]);
export type PrWatchStatus = typeof PrWatchStatus.Type;

export const PrCheckStatus = Schema.Literals(["passed", "failed", "pending", "skipped", "neutral"]);
export type PrCheckStatus = typeof PrCheckStatus.Type;

export const PrCheckItem = Schema.Struct({
  name: Schema.String,
  status: PrCheckStatus,
  conclusion: Schema.optionalKey(Schema.String),
  detailsUrl: Schema.optionalKey(Schema.String),
  runId: Schema.optionalKey(Schema.String),
});
export type PrCheckItem = typeof PrCheckItem.Type;

export const PrCommentItem = Schema.Struct({
  id: Schema.String,
  author: Schema.String,
  body: Schema.String,
  path: Schema.optionalKey(Schema.String),
  line: Schema.optionalKey(Schema.Number),
  url: Schema.optionalKey(Schema.String),
  createdAt: Schema.String,
  resolved: Schema.optionalKey(Schema.Boolean),
});
export type PrCommentItem = typeof PrCommentItem.Type;

export const PrSnapshot = Schema.Struct({
  forge: ForgeKind,
  repo: Schema.String,
  number: Schema.Number,
  title: Schema.String,
  url: Schema.String,
  state: Schema.Literals(["open", "closed", "merged"]),
  isDraft: Schema.Boolean,
  headSha: Schema.String,
  headBranch: Schema.String,
  baseBranch: Schema.String,
  mergeable: Schema.Literals(["mergeable", "conflicting", "unknown"]),
  reviewDecision: Schema.optionalKey(Schema.String),
  passedChecks: Schema.Number,
  failedChecks: Schema.Number,
  pendingChecks: Schema.Number,
  checks: Schema.Array(PrCheckItem),
  comments: Schema.Array(PrCommentItem),
  updatedAt: Schema.String,
});
export type PrSnapshot = typeof PrSnapshot.Type;

export const PrWatch = Schema.Struct({
  id: PrWatchId,
  threadId: ThreadId,
  projectId: ProjectId,
  forge: ForgeKind,
  repo: Schema.String,
  number: Schema.Number,
  url: Schema.String,
  title: Schema.String,
  until: PrWatchUntil,
  status: PrWatchStatus,
  lastHeadSha: Schema.optionalKey(Schema.String),
  lastSnapshot: Schema.optionalKey(PrSnapshot),
  lastWakeReason: Schema.optionalKey(Schema.String),
  lastError: Schema.optionalKey(Schema.String),
  lastCheckedAt: Schema.optionalKey(Schema.String),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type PrWatch = typeof PrWatch.Type;

export const WatchPrInput = Schema.Struct({
  threadId: ThreadId,
  url: Schema.optionalKey(Schema.String),
  repo: Schema.optionalKey(Schema.String),
  number: Schema.optionalKey(Schema.Number),
  until: Schema.optionalKey(PrWatchUntil),
});
export type WatchPrInput = typeof WatchPrInput.Type;

export const PrReadInput = Schema.Struct({
  threadId: Schema.optionalKey(ThreadId),
  projectId: Schema.optionalKey(ProjectId),
  url: Schema.optionalKey(Schema.String),
  repo: Schema.optionalKey(Schema.String),
  number: Schema.optionalKey(Schema.Number),
});
export type PrReadInput = typeof PrReadInput.Type;

export const PrCiLogsInput = Schema.Struct({
  threadId: Schema.optionalKey(ThreadId),
  projectId: Schema.optionalKey(ProjectId),
  url: Schema.optionalKey(Schema.String),
  repo: Schema.optionalKey(Schema.String),
  number: Schema.optionalKey(Schema.Number),
  check: Schema.optionalKey(Schema.String),
  tailLines: Schema.optionalKey(Schema.Number),
});
export type PrCiLogsInput = typeof PrCiLogsInput.Type;

export const PrCiLogsResult = Schema.Struct({
  repo: Schema.String,
  number: Schema.Number,
  checks: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      status: PrCheckStatus,
      log: Schema.String,
    }),
  ),
});
export type PrCiLogsResult = typeof PrCiLogsResult.Type;
