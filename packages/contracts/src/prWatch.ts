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

/** Where the PR's head stands against the tip of its base branch. */
export const PrBaseStatus = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("current") }),
  Schema.Struct({ kind: Schema.Literal("behind"), commits: Schema.Number }),
  Schema.Struct({ kind: Schema.Literal("unknown"), reason: Schema.String }),
]);
export type PrBaseStatus = typeof PrBaseStatus.Type;

export const PrSnapshot = Schema.Struct({
  forge: ForgeKind,
  repo: Schema.String,
  number: Schema.Number,
  title: Schema.String,
  url: Schema.String,
  state: Schema.Literals(["open", "closed", "merged"]),
  isDraft: Schema.Boolean,
  author: Schema.optionalKey(Schema.String),
  headSha: Schema.String,
  headBranch: Schema.String,
  baseBranch: Schema.String,
  /** Read only once checks have ended, so it is absent before that. */
  base: Schema.optionalKey(PrBaseStatus),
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

const PrTargetFields = PrReadInput.fields;
const NonBlank = Schema.String.check(Schema.isTrimmed(), Schema.isNonEmpty());

export const PrLink = Schema.Struct({
  threadId: ThreadId,
  projectId: ProjectId,
  forge: ForgeKind,
  repo: Schema.String,
  number: Schema.Number,
  url: Schema.String,
  title: Schema.String,
  createdAt: Schema.String,
});
export type PrLink = typeof PrLink.Type;

export const LinkPrInput = Schema.Struct({
  threadId: ThreadId,
  url: Schema.optionalKey(Schema.String),
  repo: Schema.optionalKey(Schema.String),
  number: Schema.optionalKey(Schema.Number),
});
export type LinkPrInput = typeof LinkPrInput.Type;

export const UnlinkPrInput = Schema.Struct({
  threadId: ThreadId,
  repo: Schema.optionalKey(Schema.String),
  number: Schema.optionalKey(Schema.Number),
});
export type UnlinkPrInput = typeof UnlinkPrInput.Type;

export const PrReadSection = Schema.Literals(["body", "checks", "threads", "comments", "diff"]);
export type PrReadSection = typeof PrReadSection.Type;

export const PrReviewThread = Schema.Struct({
  id: Schema.String,
  path: Schema.String,
  line: Schema.NullOr(Schema.Number),
  isResolved: Schema.Boolean,
  isOutdated: Schema.Boolean,
  comments: Schema.Array(
    Schema.Struct({ author: Schema.String, body: Schema.String, createdAt: Schema.String }),
  ),
});
export type PrReviewThread = typeof PrReviewThread.Type;

export const PrSectionsInput = Schema.Struct({
  ...PrTargetFields,
  include: Schema.optionalKey(Schema.Array(PrReadSection)),
  includeResolved: Schema.optionalKey(Schema.Boolean),
});
export type PrSectionsInput = typeof PrSectionsInput.Type;

export const PrSectionsResult = Schema.Struct({
  forge: ForgeKind,
  repo: Schema.String,
  number: Schema.Number,
  url: Schema.String,
  title: Schema.String,
  state: PrSnapshot.fields.state,
  isDraft: Schema.Boolean,
  headSha: Schema.String,
  headBranch: Schema.String,
  baseBranch: Schema.String,
  mergeability: PrSnapshot.fields.mergeable,
  reviewDecision: Schema.optionalKey(Schema.String),
  checks: Schema.Struct({
    passed: Schema.Number,
    pending: Schema.Number,
    failed: Schema.Array(Schema.String),
  }),
  unresolvedThreads: Schema.NullOr(Schema.Number),
  body: Schema.optionalKey(Schema.String),
  checkRuns: Schema.optionalKey(Schema.Array(PrCheckItem)),
  reviewThreads: Schema.optionalKey(Schema.Array(PrReviewThread)),
  comments: Schema.optionalKey(Schema.Array(PrCommentItem)),
  diff: Schema.optionalKey(Schema.Struct({ patch: Schema.String, truncated: Schema.Boolean })),
});
export type PrSectionsResult = typeof PrSectionsResult.Type;

export const PrMergeMethod = Schema.Literals(["squash", "merge", "rebase"]);
export type PrMergeMethod = typeof PrMergeMethod.Type;

export const PrMergeInput = Schema.Struct({
  ...PrTargetFields,
  expectedHeadSha: NonBlank,
  method: Schema.optionalKey(PrMergeMethod),
  auto: Schema.optionalKey(Schema.Boolean),
});
export type PrMergeInput = typeof PrMergeInput.Type;

export const PrMergeResult = Schema.Struct({
  repo: Schema.String,
  number: Schema.Number,
  url: Schema.String,
  method: PrMergeMethod,
  headSha: Schema.String,
  state: Schema.Literals(["merged", "auto-merge"]),
  message: Schema.String,
});
export type PrMergeResult = typeof PrMergeResult.Type;

export const PrUpdateInput = Schema.Struct({
  ...PrTargetFields,
  title: Schema.optionalKey(NonBlank),
  body: Schema.optionalKey(Schema.String),
  ready: Schema.optionalKey(Schema.Boolean),
});
export type PrUpdateInput = typeof PrUpdateInput.Type;

export const PrRespondInput = Schema.Struct({
  ...PrTargetFields,
  reviewThreadId: Schema.optionalKey(NonBlank),
  body: Schema.optionalKey(NonBlank),
  resolved: Schema.optionalKey(Schema.Boolean),
});
export type PrRespondInput = typeof PrRespondInput.Type;

export const PrReviewEvent = Schema.Literals(["COMMENT", "APPROVE", "REQUEST_CHANGES"]);
export type PrReviewEvent = typeof PrReviewEvent.Type;

export const PrReviewLineComment = Schema.Struct({
  path: NonBlank,
  line: Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1)),
  startLine: Schema.optionalKey(
    Schema.Number.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(1)),
  ),
  side: Schema.optionalKey(Schema.Literals(["new", "old"])),
  body: NonBlank,
});
export type PrReviewLineComment = typeof PrReviewLineComment.Type;

export const PrReviewInput = Schema.Struct({
  ...PrTargetFields,
  event: PrReviewEvent,
  body: Schema.optionalKey(Schema.String),
  expectedHeadSha: Schema.optionalKey(NonBlank),
  comments: Schema.optionalKey(Schema.Array(PrReviewLineComment).check(Schema.isMaxLength(50))),
});
export type PrReviewInput = typeof PrReviewInput.Type;

export const PrActionResult = Schema.Struct({
  repo: Schema.String,
  number: Schema.Number,
  url: Schema.String,
  message: Schema.String,
});
export type PrActionResult = typeof PrActionResult.Type;

export const PrRespondResult = Schema.Struct({
  ...PrActionResult.fields,
  replied: Schema.Boolean,
  resolved: Schema.NullOr(Schema.Boolean),
});
export type PrRespondResult = typeof PrRespondResult.Type;
