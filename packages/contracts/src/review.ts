import {
  ProjectId,
  ReviewFindingId,
  ReviewId,
  ReviewMessageId,
  ThreadId,
} from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { ModelSelection } from "./provider.ts";
import { DiffChapter, FindingAdjudication, ReviewSeats, ReviewVerdict } from "./verification.ts";

export const ReviewMode = Schema.Literals(["spark", "flash", "deep"]);
export type ReviewMode = typeof ReviewMode.Type;

export const ReviewBudget = Schema.Literals(["low", "medium", "high"]);
export type ReviewBudget = typeof ReviewBudget.Type;

export const ReviewTrigger = Schema.Literals([
  "manual",
  "auto_pr_opened",
  "auto_new_commits",
  "auto_mention",
  "auto_turn",
]);
export type ReviewTrigger = typeof ReviewTrigger.Type;

export const ReviewStatus = Schema.Literals(["queued", "running", "passed", "failed", "cancelled"]);
export type ReviewStatus = typeof ReviewStatus.Type;

export const ReviewStage = Schema.Literals([
  "queued",
  "preparing",
  "inventory",
  "reviewing",
  "verifying",
  "consolidating",
  "completed",
  "failed",
  "cancelled",
]);
export type ReviewStage = typeof ReviewStage.Type;

export const ReviewSeverity = Schema.Literals(["high", "medium", "low", "info"]);
export type ReviewSeverity = typeof ReviewSeverity.Type;

export const ReviewCategory = Schema.Literals([
  "bug",
  "security",
  "performance",
  "logic",
  "repo-rule",
  "readability",
  "test",
]);
export type ReviewCategory = typeof ReviewCategory.Type;

export const ReviewEvidenceKind = Schema.Literals([
  "reproduced",
  "traced",
  "repo-rule",
  "detector",
]);
export type ReviewEvidenceKind = typeof ReviewEvidenceKind.Type;

export const ReviewFindingState = Schema.Literals(["open", "fixed", "dismissed"]);
export type ReviewFindingState = typeof ReviewFindingState.Type;

export const ReviewVerificationStatus = Schema.Literals(["verified", "unverified", "refuted"]);
export type ReviewVerificationStatus = typeof ReviewVerificationStatus.Type;

export const ReviewCheckThreshold = Schema.Literals(["off", "info", "medium", "high"]);
export type ReviewCheckThreshold = typeof ReviewCheckThreshold.Type;

export const PullRequestReviewTarget = Schema.Struct({
  kind: Schema.Literal("pull_request"),
  prNumber: Schema.Number,
  title: Schema.String,
  url: Schema.String,
  owner: Schema.String,
  repo: Schema.String,
  baseBranch: Schema.String,
  headBranch: Schema.String,
  baseSha: Schema.optionalKey(Schema.String),
  headSha: Schema.optionalKey(Schema.String),
});
export type PullRequestReviewTarget = typeof PullRequestReviewTarget.Type;

export const BranchReviewTarget = Schema.Struct({
  kind: Schema.Literal("branch"),
  baseRef: Schema.String,
  headRef: Schema.String,
});
export type BranchReviewTarget = typeof BranchReviewTarget.Type;

export const UncommittedReviewTarget = Schema.Struct({
  kind: Schema.Literal("uncommitted"),
  stagedOnly: Schema.Boolean,
});
export type UncommittedReviewTarget = typeof UncommittedReviewTarget.Type;

export const ReviewTarget = Schema.Union([
  PullRequestReviewTarget,
  BranchReviewTarget,
  UncommittedReviewTarget,
]);
export type ReviewTarget = typeof ReviewTarget.Type;

export const ReviewFinding = Schema.Struct({
  id: ReviewFindingId,
  reviewId: ReviewId,
  severity: ReviewSeverity,
  category: ReviewCategory,
  title: Schema.String,
  summary: Schema.String,
  filePath: Schema.String,
  startLine: Schema.optionalKey(Schema.Number),
  endLine: Schema.optionalKey(Schema.Number),
  evidenceKind: ReviewEvidenceKind,
  evidence: Schema.String,
  suggestedPatch: Schema.optionalKey(Schema.String),
  verificationStatus: ReviewVerificationStatus,
  verificationNote: Schema.optionalKey(Schema.String),
  state: ReviewFindingState,
  dismissReason: Schema.optionalKey(Schema.String),
  adjudication: Schema.optionalKey(FindingAdjudication),
  createdAt: Schema.String,
  updatedAt: Schema.String,
});
export type ReviewFinding = typeof ReviewFinding.Type;

export const ReviewMessage = Schema.Struct({
  id: ReviewMessageId,
  reviewId: ReviewId,
  role: Schema.Literals(["user", "assistant"]),
  content: Schema.String,
  createdAt: Schema.String,
});
export type ReviewMessage = typeof ReviewMessage.Type;

export const ReviewDiffFile = Schema.Struct({
  path: Schema.String,
  oldPath: Schema.optionalKey(Schema.String),
  status: Schema.Literals(["added", "modified", "deleted", "renamed"]),
  additions: Schema.Number,
  deletions: Schema.Number,
  patch: Schema.String,
});
export type ReviewDiffFile = typeof ReviewDiffFile.Type;

export const ReviewMetrics = Schema.Struct({
  filesReviewed: Schema.Number,
  filesOmitted: Schema.Number,
  unitsTotal: Schema.Number,
  unitsCompleted: Schema.Number,
  candidatesFound: Schema.Number,
  candidatesVerified: Schema.Number,
  candidatesRefuted: Schema.Number,
  durationMs: Schema.Number,
  modelCalls: Schema.Number,
});
export type ReviewMetrics = typeof ReviewMetrics.Type;

export const ReviewSummary = Schema.Struct({
  id: ReviewId,
  projectId: ProjectId,
  projectName: Schema.String,
  title: Schema.String,
  target: ReviewTarget,
  mode: ReviewMode,
  budget: ReviewBudget,
  modelSelection: Schema.NullOr(ModelSelection),
  trigger: ReviewTrigger,
  status: ReviewStatus,
  stage: ReviewStage,
  stageMessage: Schema.optionalKey(Schema.String),
  summary: Schema.optionalKey(Schema.String),
  instructions: Schema.optionalKey(Schema.String),
  findingCounts: Schema.Struct({
    high: Schema.Number,
    medium: Schema.Number,
    low: Schema.Number,
    info: Schema.Number,
    total: Schema.Number,
  }),
  metrics: ReviewMetrics,
  worktreePath: Schema.optionalKey(Schema.String),
  seats: Schema.optionalKey(ReviewSeats),
  verdict: Schema.optionalKey(ReviewVerdict),
  postedToPrAt: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(Schema.String),
  createdAt: Schema.String,
  updatedAt: Schema.String,
  completedAt: Schema.optionalKey(Schema.String),
});
export type ReviewSummary = typeof ReviewSummary.Type;

export const ReviewDetail = Schema.Struct({
  review: ReviewSummary,
  findings: Schema.Array(ReviewFinding),
  messages: Schema.Array(ReviewMessage),
  diffFiles: Schema.Array(ReviewDiffFile),
  chapters: Schema.optionalKey(Schema.Array(DiffChapter)),
});
export type ReviewDetail = typeof ReviewDetail.Type;

export const AutoReviewTriggers = Schema.Struct({
  onPrOpened: Schema.Boolean,
  onNewCommits: Schema.Boolean,
  onMention: Schema.Boolean,
  mentionHandle: Schema.String,
  skipDrafts: Schema.Boolean,
  onTurnComplete: Schema.Boolean,
});
export type AutoReviewTriggers = typeof AutoReviewTriggers.Type;

export const AutoReviewPosting = Schema.Struct({
  postResultsToPr: Schema.Boolean,
  maxInlineComments: Schema.Number,
  checkThreshold: ReviewCheckThreshold,
});
export type AutoReviewPosting = typeof AutoReviewPosting.Type;

export const ReviewSettings = Schema.Struct({
  autoReviewEnabled: Schema.Boolean,
  mode: ReviewMode,
  budget: ReviewBudget,
  modelSelection: Schema.NullOr(ModelSelection),
  verifierModelSelection: Schema.NullOr(ModelSelection),
  triggers: AutoReviewTriggers,
  posting: AutoReviewPosting,
  pollIntervalMinutes: Schema.Number,
  excludedProjectIds: Schema.Array(ProjectId),
  ignoredPaths: Schema.Array(Schema.String),
  reportLowSeverity: Schema.Boolean,
  guidelines: Schema.String,
  updatedAt: Schema.String,
});
export type ReviewSettings = typeof ReviewSettings.Type;

export const UpdateReviewSettingsInput = Schema.Struct({
  autoReviewEnabled: Schema.optionalKey(Schema.Boolean),
  mode: Schema.optionalKey(ReviewMode),
  budget: Schema.optionalKey(ReviewBudget),
  modelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  verifierModelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  triggers: Schema.optionalKey(
    Schema.Struct({
      onPrOpened: Schema.optionalKey(Schema.Boolean),
      onNewCommits: Schema.optionalKey(Schema.Boolean),
      onMention: Schema.optionalKey(Schema.Boolean),
      mentionHandle: Schema.optionalKey(Schema.String),
      skipDrafts: Schema.optionalKey(Schema.Boolean),
      onTurnComplete: Schema.optionalKey(Schema.Boolean),
    }),
  ),
  posting: Schema.optionalKey(
    Schema.Struct({
      postResultsToPr: Schema.optionalKey(Schema.Boolean),
      maxInlineComments: Schema.optionalKey(Schema.Number),
      checkThreshold: Schema.optionalKey(ReviewCheckThreshold),
    }),
  ),
  pollIntervalMinutes: Schema.optionalKey(Schema.Number),
  excludedProjectIds: Schema.optionalKey(Schema.Array(ProjectId)),
  ignoredPaths: Schema.optionalKey(Schema.Array(Schema.String)),
  reportLowSeverity: Schema.optionalKey(Schema.Boolean),
  guidelines: Schema.optionalKey(Schema.String),
});
export type UpdateReviewSettingsInput = typeof UpdateReviewSettingsInput.Type;

export const CreateReviewInput = Schema.Struct({
  projectId: ProjectId,
  target: ReviewTarget,
  /** Reviews this thread's worktree instead of the project folder. */
  threadId: Schema.optionalKey(ThreadId),
  mode: Schema.optionalKey(ReviewMode),
  budget: Schema.optionalKey(ReviewBudget),
  modelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  instructions: Schema.optionalKey(Schema.String),
  trigger: Schema.optionalKey(ReviewTrigger),
});
export type CreateReviewInput = typeof CreateReviewInput.Type;

export const UpdateFindingInput = Schema.Struct({
  state: ReviewFindingState,
  dismissReason: Schema.optionalKey(Schema.String),
});
export type UpdateFindingInput = typeof UpdateFindingInput.Type;

export const ReviewChatInput = Schema.Struct({
  message: Schema.String,
  rerun: Schema.optionalKey(Schema.Boolean),
});
export type ReviewChatInput = typeof ReviewChatInput.Type;

export const PostReviewToPrResult = Schema.Struct({
  reviewId: ReviewId,
  postedComments: Schema.Number,
  prUrl: Schema.String,
  postedAt: Schema.String,
});
export type PostReviewToPrResult = typeof PostReviewToPrResult.Type;

export const AutoReviewCheckResult = Schema.Struct({
  checkedProjects: Schema.Number,
  queuedReviews: Schema.Array(ReviewId),
  checkedAt: Schema.String,
});
export type AutoReviewCheckResult = typeof AutoReviewCheckResult.Type;

export const ReviewUpsertedEvent = Schema.Struct({
  kind: Schema.Literals(["review.upserted"]),
  review: ReviewSummary,
});

export const ReviewDeletedEvent = Schema.Struct({
  kind: Schema.Literals(["review.deleted"]),
  reviewId: ReviewId,
});

export const ReviewSettingsUpdatedEvent = Schema.Struct({
  kind: Schema.Literals(["reviewSettings.updated"]),
  settings: ReviewSettings,
});
