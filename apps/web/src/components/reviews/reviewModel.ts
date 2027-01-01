import type {
  FindingPlacement,
  ReviewBudget,
  ReviewCategory,
  ReviewCheckThreshold,
  ReviewEvidenceKind,
  ReviewFinding,
  ReviewFindingState,
  ReviewMode,
  ReviewSeverity,
  ReviewStage,
  ReviewSummary,
  ReviewTarget,
  ReviewTrigger,
  ReviewVerificationStatus,
} from "@scuttle/contracts";
import { compareIsoDesc } from "@/lib/collections.ts";

export type ReviewFilter = "all" | "running" | "findings" | "clean";
export type ReviewOutcome = "running" | "findings" | "clean" | "error" | "cancelled";
export type SeverityFilter = ReviewSeverity | "all";

export const SEVERITY_ORDER: ReadonlyArray<ReviewSeverity> = ["high", "medium", "low", "info"];

export const SEVERITY_LABEL: Record<ReviewSeverity, string> = {
  high: "High",
  medium: "Medium",
  low: "Low",
  info: "Info",
};

export const CATEGORY_LABEL: Record<ReviewCategory, string> = {
  bug: "Bug",
  security: "Security",
  performance: "Performance",
  logic: "Logic",
  "repo-rule": "Repo rule",
  readability: "Readability",
  test: "Tests",
};

export const EVIDENCE_LABEL: Record<ReviewEvidenceKind, string> = {
  reproduced: "Reproduced",
  traced: "Traced",
  "repo-rule": "Repo rule",
  detector: "Detector",
};

export const VERIFICATION_LABEL: Record<ReviewVerificationStatus, string> = {
  verified: "Verified",
  unverified: "Unverified",
  refuted: "Refuted",
};

export const FINDING_STATE_LABEL: Record<ReviewFindingState, string> = {
  open: "Open",
  fixed: "Fixed",
  dismissed: "Dismissed",
};

export const REVIEW_MODES: ReadonlyArray<ReviewMode> = ["spark", "flash", "deep"];

export const MODE_LABEL: Record<ReviewMode, string> = {
  spark: "Spark",
  flash: "Flash",
  deep: "Deep",
};

export const MODE_DESCRIPTION: Record<ReviewMode, string> = {
  spark: "One fast pass over the changed lines.",
  flash: "Reads the code around each change and checks its findings.",
  deep: "Traces callers across the repository and verifies every finding.",
};

export const MODE_OPTIONS = REVIEW_MODES.map((value) => ({ value, label: MODE_LABEL[value] }));

export const BUDGET_OPTIONS: ReadonlyArray<{
  readonly value: ReviewBudget;
  readonly label: string;
}> = [
  { value: "low", label: "Low" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
];

export const THRESHOLD_OPTIONS: ReadonlyArray<{
  readonly value: ReviewCheckThreshold;
  readonly label: string;
}> = [
  { value: "off", label: "Off" },
  { value: "info", label: "Info" },
  { value: "medium", label: "Medium" },
  { value: "high", label: "High" },
];

const TRIGGER_LABEL: Record<Exclude<ReviewTrigger, "manual">, string> = {
  auto_pr_opened: "Started when the pull request opened",
  auto_new_commits: "Started by new commits",
  auto_mention: "Started by a mention",
  auto_turn: "Started after an agent turn",
};

const plural = (count: number, noun: string) => `${count} ${noun}${count === 1 ? "" : "s"}`;

/** `3 findings in 5 files`, with the files the review left out when there were any. */
export const verdictCountLabel = ({
  findingCounts,
  metrics,
}: Pick<ReviewSummary, "findingCounts" | "metrics">): string => {
  const { total } = findingCounts;
  const skipped = metrics.filesOmitted === 0 ? "" : `, ${metrics.filesOmitted} skipped`;
  return `${total === 0 ? "No findings" : plural(total, "finding")} in ${plural(metrics.filesReviewed, "file")}${skipped}`;
};

export const triggerLabel = (trigger: ReviewTrigger): string | null =>
  trigger === "manual" ? null : TRIGGER_LABEL[trigger];

export const isReviewActive = (review: Pick<ReviewSummary, "status">): boolean =>
  review.status === "queued" || review.status === "running";

/** `failed` covers a crashed run and a finished one whose findings fail the check. */
export const reviewOutcome = (review: ReviewSummary): ReviewOutcome => {
  if (isReviewActive(review)) return "running";
  if (review.status === "cancelled") return "cancelled";
  if (review.status === "failed" && review.stage !== "completed") return "error";
  return review.findingCounts.total > 0 ? "findings" : "clean";
};

export const OUTCOME_LABEL: Record<ReviewOutcome, string> = {
  running: "Running",
  findings: "Has findings",
  clean: "Clean",
  error: "Failed",
  cancelled: "Cancelled",
};

export const targetLabel = (target: ReviewTarget): string => {
  switch (target.kind) {
    case "pull_request":
      return `#${target.prNumber}`;
    case "branch":
      return target.headRef;
    case "uncommitted":
      return target.stagedOnly ? "Staged changes" : "Uncommitted";
  }
};

export const targetTitle = (target: ReviewTarget): string => {
  switch (target.kind) {
    case "pull_request":
      return `Pull request #${target.prNumber}`;
    case "branch":
      return `${target.headRef} into ${target.baseRef}`;
    case "uncommitted":
      return target.stagedOnly ? "Staged changes" : "Uncommitted changes";
  }
};

const searchFields = (review: ReviewSummary): ReadonlyArray<string> => [
  review.title,
  review.projectName,
  targetTitle(review.target),
  ...(review.target.kind === "pull_request"
    ? [`${review.target.owner}/${review.target.repo}#${review.target.prNumber}`]
    : []),
];

export const matchesReviewQuery = (review: ReviewSummary, query: string): boolean => {
  const needle = query.trim().toLowerCase();
  return (
    needle.length === 0 ||
    searchFields(review).some((field) => field.toLowerCase().includes(needle))
  );
};

export const filterReviews = (
  reviews: ReadonlyArray<ReviewSummary>,
  filter: {
    readonly tab: ReviewFilter;
    readonly query: string;
    readonly projectId: string | null;
  },
): ReadonlyArray<ReviewSummary> =>
  reviews.filter(
    (review) =>
      (filter.tab === "all" || reviewOutcome(review) === filter.tab) &&
      (filter.projectId === null || review.projectId === filter.projectId) &&
      matchesReviewQuery(review, filter.query),
  );

/** Running reviews first, then the newest. */
export const sortReviews = (reviews: ReadonlyArray<ReviewSummary>): ReadonlyArray<ReviewSummary> =>
  reviews.toSorted(
    (a, b) =>
      Number(isReviewActive(b)) - Number(isReviewActive(a)) ||
      compareIsoDesc(a.createdAt, b.createdAt),
  );

export interface ReviewAttention {
  readonly running: number;
  readonly withFindings: number;
}

export const reviewAttention = (reviews: ReadonlyArray<ReviewSummary>): ReviewAttention => {
  const outcomes = reviews.map(reviewOutcome);
  return {
    running: outcomes.filter((outcome) => outcome === "running").length,
    withFindings: outcomes.filter((outcome) => outcome === "findings").length,
  };
};

const severityRank = (finding: ReviewFinding) => SEVERITY_ORDER.indexOf(finding.severity);

export const filterFindings = (
  findings: ReadonlyArray<ReviewFinding>,
  filter: { readonly state: ReviewFindingState; readonly severity: SeverityFilter },
): ReadonlyArray<ReviewFinding> =>
  findings
    .filter(
      (finding) =>
        finding.state === filter.state &&
        (filter.severity === "all" || finding.severity === filter.severity),
    )
    .toSorted(
      (a, b) =>
        severityRank(a) - severityRank(b) ||
        a.filePath.localeCompare(b.filePath) ||
        (a.startLine ?? 0) - (b.startLine ?? 0),
    );

export interface FindingGroups {
  readonly ranked: ReadonlyArray<ReviewFinding>;
  readonly collapsed: ReadonlyArray<ReviewFinding>;
  readonly suppressed: ReadonlyArray<ReviewFinding>;
}

/** Splits open findings by placement, keeping the server's order, which puts the strongest first. */
export const groupFindings = (
  findings: ReadonlyArray<ReviewFinding>,
  filter: { readonly state: ReviewFindingState; readonly severity: SeverityFilter },
): FindingGroups => {
  const sorted = filterFindings(findings, filter);
  if (filter.state !== "open" || sorted.every((finding) => finding.adjudication === undefined)) {
    return { ranked: sorted, collapsed: [], suppressed: [] };
  }
  const placed = (placement: FindingPlacement) =>
    findings.filter(
      (finding) =>
        sorted.includes(finding) && (finding.adjudication?.placement ?? "ranked") === placement,
    );
  return {
    ranked: placed("ranked"),
    collapsed: placed("collapsed"),
    suppressed: placed("suppressed"),
  };
};

export const countFindings = (
  findings: ReadonlyArray<ReviewFinding>,
): ReviewSummary["findingCounts"] => {
  const count = (severity: ReviewSeverity) =>
    findings.filter((finding) => finding.severity === severity).length;
  return {
    high: count("high"),
    medium: count("medium"),
    low: count("low"),
    info: count("info"),
    total: findings.length,
  };
};

export const severityCountsLabel = (counts: ReviewSummary["findingCounts"]): string =>
  SEVERITY_ORDER.filter((severity) => counts[severity] > 0)
    .map((severity) => `${counts[severity]} ${SEVERITY_LABEL[severity].toLowerCase()}`)
    .join(", ");

export const findingLocation = (finding: Pick<ReviewFinding, "filePath" | "startLine">): string =>
  finding.startLine === undefined ? finding.filePath : `${finding.filePath}:${finding.startLine}`;

export type PipelineStage = Exclude<ReviewStage, "completed" | "failed" | "cancelled">;

export const PIPELINE: ReadonlyArray<{ readonly id: PipelineStage; readonly label: string }> = [
  { id: "queued", label: "Queued" },
  { id: "preparing", label: "Preparing" },
  { id: "inventory", label: "Inventory" },
  { id: "reviewing", label: "Reviewing" },
  { id: "verifying", label: "Verifying" },
  { id: "consolidating", label: "Consolidating" },
];

export type PipelineState = "done" | "current" | "waiting";

export const pipelineStates = (
  stage: ReviewStage,
): ReadonlyArray<{
  readonly id: PipelineStage;
  readonly label: string;
  readonly state: PipelineState;
}> => {
  const current = PIPELINE.findIndex((step) => step.id === stage);
  const reached = current === -1 ? (stage === "completed" ? PIPELINE.length : 0) : current;
  return PIPELINE.map((step, index) => ({
    ...step,
    state: index < reached ? "done" : index === current ? "current" : "waiting",
  }));
};
