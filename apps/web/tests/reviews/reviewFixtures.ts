import type {
  GitBranchInfo,
  ModelSelection,
  ReviewFinding,
  ReviewSettings,
  ReviewSummary,
} from "@scuttle/contracts";
import { ProjectId, ProviderId, ReviewFindingId, ReviewId } from "@scuttle/shared/ids";

const AT = "2026-12-20T10:00:00.000Z";

export const counts = (
  overrides: Partial<ReviewSummary["findingCounts"]> = {},
): ReviewSummary["findingCounts"] => {
  const base = { high: 0, medium: 0, low: 0, info: 0, ...overrides };
  return { ...base, total: overrides.total ?? base.high + base.medium + base.low + base.info };
};

export const makeReview = (
  id: string,
  overrides: Partial<Omit<ReviewSummary, "id">> = {},
): ReviewSummary => ({
  id: ReviewId.make(id),
  projectId: ProjectId.make("p1"),
  projectName: "atlas-checkout",
  title: "Refresh the session before a long save",
  target: {
    kind: "pull_request",
    prNumber: 479,
    title: "Refresh the session before a long save",
    url: "https://github.com/northwind/atlas/pull/479",
    owner: "northwind",
    repo: "atlas",
    baseBranch: "main",
    headBranch: "fix/session-refresh",
  },
  mode: "flash",
  budget: "medium",
  modelSelection: null,
  trigger: "manual",
  status: "passed",
  stage: "completed",
  findingCounts: counts(),
  metrics: {
    filesReviewed: 4,
    filesOmitted: 0,
    unitsTotal: 4,
    unitsCompleted: 4,
    candidatesFound: 0,
    candidatesVerified: 0,
    candidatesRefuted: 0,
    durationMs: 1_000,
    modelCalls: 2,
  },
  createdAt: AT,
  updatedAt: AT,
  ...overrides,
});

export const makeFinding = (
  id: string,
  overrides: Partial<Omit<ReviewFinding, "id">> = {},
): ReviewFinding => ({
  id: ReviewFindingId.make(id),
  reviewId: ReviewId.make("r1"),
  severity: "medium",
  category: "bug",
  title: "A failed save deletes the local draft",
  summary: "The draft is removed before the request resolves.",
  filePath: "src/editor/saveDraft.ts",
  evidenceKind: "traced",
  evidence: "The delete runs on line 22.",
  verificationStatus: "verified",
  state: "open",
  createdAt: AT,
  updatedAt: AT,
  ...overrides,
});

export const makeSettings = (overrides: Partial<ReviewSettings> = {}): ReviewSettings => ({
  autoReviewEnabled: false,
  mode: "flash",
  budget: "medium",
  modelSelection: null,
  verifierModelSelection: null,
  triggers: {
    onPrOpened: true,
    onNewCommits: true,
    onMention: true,
    mentionHandle: "@scuttle",
    skipDrafts: true,
    onTurnComplete: false,
  },
  posting: { postResultsToPr: true, maxInlineComments: 10, checkThreshold: "high" },
  pollIntervalMinutes: 5,
  excludedProjectIds: [],
  ignoredPaths: [],
  reportLowSeverity: true,
  guidelines: "",
  updatedAt: AT,
  ...overrides,
});

export const branchNamed = (
  name: string,
  flags: Partial<Omit<GitBranchInfo, "name">> = {},
): GitBranchInfo => ({
  name,
  isCurrent: false,
  isDefault: false,
  isWorktree: false,
  ...flags,
});

export const FAST_MODEL: ModelSelection = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model: "claude-haiku-5-5",
};
