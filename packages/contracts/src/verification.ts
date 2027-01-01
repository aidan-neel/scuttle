import { ProjectId, ReviewId, ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { ModelTierConfig, ScopedModelTierConfigs } from "./astack.ts";
import { ModelSelection } from "./provider.ts";
import type { UsageLimitWindow } from "./usageLimits.ts";

export const MODEL_STACK_PRESET_IDS = ["best-quality", "stretch-quotas", "fast-cheap"] as const;
export const ModelStackPresetId = Schema.Literals([...MODEL_STACK_PRESET_IDS]);
export type ModelStackPresetId = typeof ModelStackPresetId.Type;

export const ModelStackPolicy = Schema.Struct({
  /** Percent used at which a thread moves off an account between turns. Null waits for the cap. */
  moveAtUsedPercent: Schema.NullOr(Schema.Number),
  /** Percent a stack seat needs left before new work starts on it. Zero uses it to the end. */
  minSeatRemainingPercent: Schema.Number,
  escalateOnFailedChecks: Schema.Boolean,
});
export type ModelStackPolicy = typeof ModelStackPolicy.Type;

export const MODEL_STACK_POLICIES: Readonly<Record<ModelStackPresetId, ModelStackPolicy>> = {
  "best-quality": {
    moveAtUsedPercent: null,
    minSeatRemainingPercent: 0,
    escalateOnFailedChecks: false,
  },
  "stretch-quotas": {
    moveAtUsedPercent: 88,
    minSeatRemainingPercent: 12,
    escalateOnFailedChecks: false,
  },
  "fast-cheap": {
    moveAtUsedPercent: null,
    minSeatRemainingPercent: 0,
    escalateOnFailedChecks: true,
  },
};

export const ModelStackPresetPreview = Schema.Struct({
  id: ModelStackPresetId,
  config: ModelTierConfig,
  policy: ModelStackPolicy,
  /** Separate quota accounts a thread can move between. */
  quotaPools: Schema.Number,
});
export type ModelStackPresetPreview = typeof ModelStackPresetPreview.Type;

export const AppliedModelStackPreset = Schema.Struct({
  id: ModelStackPresetId,
  edited: Schema.Boolean,
});
export type AppliedModelStackPreset = typeof AppliedModelStackPreset.Type;

export const ModelStackPresets = Schema.Struct({
  presets: Schema.Array(ModelStackPresetPreview),
  applied: Schema.NullOr(AppliedModelStackPreset),
  canRestore: Schema.Boolean,
});
export type ModelStackPresets = typeof ModelStackPresets.Type;

export const ApplyModelStackPresetInput = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("apply"), preset: ModelStackPresetId }),
  Schema.Struct({ kind: Schema.Literal("restore") }),
]);
export type ApplyModelStackPresetInput = typeof ApplyModelStackPresetInput.Type;

export const ApplyModelStackPresetResult = Schema.Struct({
  modelTiers: ScopedModelTierConfigs,
  presets: ModelStackPresets,
});
export type ApplyModelStackPresetResult = typeof ApplyModelStackPresetResult.Type;

export const DIFF_CHAPTER_KINDS = [
  "contracts",
  "core",
  "interface",
  "tests",
  "docs",
  "mechanical",
] as const;
export const DiffChapterKind = Schema.Literals([...DIFF_CHAPTER_KINDS]);
export type DiffChapterKind = typeof DiffChapterKind.Type;

export const DiffChapter = Schema.Struct({
  kind: DiffChapterKind,
  files: Schema.Array(Schema.String),
  additions: Schema.Number,
  deletions: Schema.Number,
  folded: Schema.Boolean,
});
export type DiffChapter = typeof DiffChapter.Type;

export const ProofCheckKind = Schema.Literals(["typecheck", "lint", "test"]);
export type ProofCheckKind = typeof ProofCheckKind.Type;

export const ProofCheck = Schema.Struct({
  kind: ProofCheckKind,
  directory: Schema.String,
  command: Schema.String,
  status: Schema.Literals(["pending", "running", "passed", "failed", "timed-out"]),
  exitCode: Schema.optionalKey(Schema.Number),
  durationMs: Schema.optionalKey(Schema.Number),
  excerpt: Schema.String,
});
export type ProofCheck = typeof ProofCheck.Type;

export const TreeBinding = Schema.Struct({
  worktreePath: Schema.String,
  branch: Schema.NullOr(Schema.String),
  headSha: Schema.String,
  /** Hash of every uncommitted change, so an edit after the checks ran is visible. */
  treeHash: Schema.String,
  dirty: Schema.Boolean,
});
export type TreeBinding = typeof TreeBinding.Type;

export const BrowserProof = Schema.Struct({
  url: Schema.String,
  screenshotPath: Schema.String,
  capturedAt: Schema.String,
  consoleErrorCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  failedRequestCount: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  consoleErrors: Schema.Array(Schema.String),
  failedRequests: Schema.Array(Schema.String),
});
export type BrowserProof = typeof BrowserProof.Type;

export const ProofBundle = Schema.Struct({
  browserProof: Schema.optionalKey(BrowserProof),
  reviewId: ReviewId,
  binding: TreeBinding,
  status: Schema.Literals(["running", "passed", "failed", "interrupted"]),
  checks: Schema.Array(ProofCheck),
  startedAt: Schema.String,
  completedAt: Schema.optionalKey(Schema.String),
});
export type ProofBundle = typeof ProofBundle.Type;

export const ProofFreshness = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("current") }),
  Schema.Struct({
    kind: Schema.Literal("stale"),
    reason: Schema.Literals(["commit", "worktree", "missing"]),
  }),
]);
export type ProofFreshness = typeof ProofFreshness.Type;

export const ReviewProof = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("ready"),
    bundle: ProofBundle,
    freshness: ProofFreshness,
  }),
  Schema.Struct({ kind: Schema.Literal("not-run") }),
  Schema.Struct({
    kind: Schema.Literal("unavailable"),
    reason: Schema.Literals(["not-checked-out", "no-checks", "no-worktree", "no-dependencies"]),
  }),
]);
export type ReviewProof = typeof ReviewProof.Type;

export const ReviewProofUpdatedEvent = Schema.Struct({
  kind: Schema.Literals(["reviewProof.updated"]),
  reviewId: ReviewId,
  proof: ReviewProof,
});

export const FindingVoter = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal("model"),
    vendor: Schema.String,
    selection: ModelSelection,
  }),
  Schema.Struct({ kind: Schema.Literal("detector") }),
  Schema.Struct({ kind: Schema.Literal("check"), check: ProofCheckKind }),
]);
export type FindingVoter = typeof FindingVoter.Type;

export const FindingVote = Schema.Struct({
  voter: FindingVoter,
  stance: Schema.Literals(["flagged", "confirmed", "refuted", "silent"]),
  note: Schema.optionalKey(Schema.String),
});
export type FindingVote = typeof FindingVote.Type;

export const FindingAgreement = Schema.Literals(["consensus", "dissent", "single"]);
export type FindingAgreement = typeof FindingAgreement.Type;

/** `ranked` leads the review, `collapsed` waits behind it, `suppressed` matches a past dismissal. */
export const FindingPlacement = Schema.Literals(["ranked", "collapsed", "suppressed"]);
export type FindingPlacement = typeof FindingPlacement.Type;

export const FindingAdjudication = Schema.Struct({
  placement: FindingPlacement,
  agreement: FindingAgreement,
  votes: Schema.Array(FindingVote),
});
export type FindingAdjudication = typeof FindingAdjudication.Type;

export const MAX_RANKED_FINDINGS = 5;

export const ReviewSeats = Schema.Struct({
  authorVendor: Schema.NullOr(Schema.String),
  reviewers: Schema.Array(ModelSelection),
  verifier: ModelSelection,
  /** `same-vendor` means no second vendor was available, or the user pinned one. */
  independence: Schema.Literals(["cross-vendor", "same-vendor", "unknown-author"]),
  pinned: Schema.Boolean,
});
export type ReviewSeats = typeof ReviewSeats.Type;

export const ReviewVerdict = Schema.Struct({
  /** `unproven` means no local check voted, so the models alone cannot clear the change. */
  outcome: Schema.Literals(["ready", "needs-work", "unproven"]),
  checks: Schema.Literals(["passed", "failed", "none"]),
  ranked: Schema.Number,
  collapsed: Schema.Number,
  suppressed: Schema.Number,
});
export type ReviewVerdict = typeof ReviewVerdict.Type;

export const DismissalPattern = Schema.Struct({
  projectId: ProjectId,
  key: Schema.String,
  category: Schema.String,
  words: Schema.Array(Schema.String),
  files: Schema.Array(Schema.String),
  count: Schema.Number,
  updatedAt: Schema.String,
});
export type DismissalPattern = typeof DismissalPattern.Type;

export const QuotaPressureWindow = Schema.Struct({
  label: Schema.String,
  usedPercent: Schema.Number,
  resetsAt: Schema.optionalKey(Schema.String),
});

/** The context saved when a thread leaves an account, written before the account locks it out. */
export const QuotaHandoff = Schema.Struct({
  id: Schema.String,
  threadId: ThreadId,
  turnId: TurnId,
  trigger: Schema.Literals(["approaching", "capped"]),
  relief: Schema.Literals(["account", "vendor"]),
  from: ModelSelection,
  to: ModelSelection,
  window: Schema.optionalKey(QuotaPressureWindow),
  summary: Schema.String,
  createdAt: Schema.String,
});
export type QuotaHandoff = typeof QuotaHandoff.Type;

export const QuotaHandoffList = Schema.Array(QuotaHandoff);

export interface QuotaBurn {
  readonly pace: "steady" | "fast" | "capped";
  /** Set while the window is on course to run out before it resets. */
  readonly runsOutAt?: string;
}

const MIN_ELAPSED_SHARE = 0.05;

const windowMinutesOf = (window: UsageLimitWindow): number | undefined =>
  window.windowMinutes ??
  { session: 300, weekly: 10_080, monthly: undefined, other: undefined }[window.kind];

/** Projects a window's use so far to its reset. Undefined while there is too little to project. */
export const quotaBurn = (window: UsageLimitWindow, nowMs: number): QuotaBurn | undefined => {
  if (window.status === "exhausted" || window.usedPercent >= 100) return { pace: "capped" };
  const minutes = windowMinutesOf(window);
  const resetMs = window.resetsAt === undefined ? Number.NaN : Date.parse(window.resetsAt);
  if (minutes === undefined || !(resetMs > nowMs)) return undefined;

  const lengthMs = minutes * 60_000;
  const elapsedMs = lengthMs - (resetMs - nowMs);
  if (elapsedMs < lengthMs * MIN_ELAPSED_SHARE) return undefined;
  if (window.usedPercent <= 0) return { pace: "steady" };

  const runsOutMs = nowMs + (window.remainingPercent / window.usedPercent) * elapsedMs;
  return runsOutMs < resetMs
    ? { pace: "fast", runsOutAt: new Date(runsOutMs).toISOString() }
    : { pace: "steady" };
};
