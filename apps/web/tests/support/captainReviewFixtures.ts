import type {
  BrowserProof,
  FindingVote,
  HunkVerdict,
  ProofBundle,
  ProviderKind,
  ReviewDetail,
  ReviewDiffFile,
  ReviewFinding,
  ReviewProof,
  ReviewSummary,
  UpsertHunkVerdictRequest,
} from "@scuttle/contracts";
import { HunkVerdictId, ProviderId, ReviewId, ThreadId } from "@scuttle/shared/ids";
import { createHash } from "node:crypto";
import type { Loadable } from "../../src/components/reviews/useReviews.ts";
import { makeFinding, makeReview } from "../reviews/reviewFixtures.ts";

export const PATH = "src/routes/failures.ts";
export const FIRST_HUNK = [
  "@@ -12,3 +12,4 @@ export const listFailures = route({",
  " export const listFailures = route({",
  "-  query: { limit: int() },",
  "+  query: { limit: int().max(100),",
  "+           before: cursor() },",
  "   handler: async ({ query, user }) => {",
];
export const SECOND_HUNK = [
  "@@ -40,2 +41,3 @@ const toFailure = (row) => ({",
  " const toFailure = (row) => ({",
  "+  body: row.responseBody,",
  " });",
];
export const FILE: ReviewDiffFile = {
  path: PATH,
  status: "modified",
  additions: 3,
  deletions: 1,
  patch: [...FIRST_HUNK, ...SECOND_HUNK, ""].join("\n"),
};

export const serverHash = (filePath: string, lines: ReadonlyArray<string>) =>
  createHash("sha256")
    .update(
      JSON.stringify([
        filePath,
        lines
          .map((line) => line.replace(/\r$/, ""))
          .filter((line) => line.startsWith("+") || line.startsWith("-")),
      ]),
    )
    .digest("hex");

export const verdictFor = (
  lines: ReadonlyArray<string>,
  overrides: Partial<HunkVerdict> = {},
): HunkVerdict => ({
  id: HunkVerdictId.make("v1"),
  threadId: ThreadId.make("t1"),
  filePath: PATH,
  contentHash: serverHash(PATH, lines),
  verdict: "keep",
  comment: null,
  updatedAt: "2026-12-20T10:00:00.000Z",
  ...overrides,
});

export const fromRequest = (request: UpsertHunkVerdictRequest): HunkVerdict => ({
  ...verdictFor([]),
  ...request,
  comment: request.comment ?? null,
});

const reviewer = (providerKind: ProviderKind, model: string) => ({
  providerId: ProviderId.make(providerKind),
  providerKind,
  model,
});
const CLAUDE = reviewer("claude", "claude-opus-5-6");
const CODEX = reviewer("codex", "gpt-6.3-astra");
const GEMINI = reviewer("antigravity", "gemini-4-carbon");
const VENDOR = { claude: "anthropic", codex: "openai", antigravity: "google" };

export const vote = (
  kind: keyof typeof VENDOR,
  stance: FindingVote["stance"] = "flagged",
): FindingVote => {
  const selection = { claude: CLAUDE, codex: CODEX, antigravity: GEMINI }[kind];
  return { voter: { kind: "model", vendor: VENDOR[kind], selection }, stance };
};

export const voted = (
  id: string,
  severity: ReviewFinding["severity"],
  votes: ReadonlyArray<FindingVote>,
  overrides: Partial<ReviewFinding> = {},
) =>
  makeFinding(id, {
    title: id,
    severity,
    filePath: PATH,
    startLine: 13,
    adjudication: {
      placement: "ranked",
      agreement: votes.length > 1 ? "consensus" : "single",
      votes,
    },
    ...overrides,
  });

export const SEATS: NonNullable<ReviewSummary["seats"]> = {
  authorVendor: "anthropic",
  reviewers: [CLAUDE, CODEX, GEMINI],
  verifier: CODEX,
  independence: "cross-vendor",
  pinned: false,
};

const CHECKS: ProofBundle["checks"] = [
  ["typecheck", 8_000, ""] as const,
  ["lint", 3_000, ""] as const,
  ["test", 20_000, "Test Files  12 passed (12)\n     Tests  386 passed (386)"] as const,
].map(([kind, durationMs, excerpt]) => ({
  kind,
  directory: ".",
  command: kind,
  status: "passed",
  exitCode: 0,
  durationMs,
  excerpt,
}));

export const BROWSER: BrowserProof = {
  url: "http://localhost:4173/failures?status=500",
  screenshotPath: "/data/proofs/one.png",
  capturedAt: "2026-12-20T10:01:00.000Z",
  consoleErrorCount: 0,
  failedRequestCount: 0,
  consoleErrors: [],
  failedRequests: [],
};

export const proof = (overrides: Partial<ProofBundle> = {}): Loadable<ReviewProof> => ({
  kind: "ready",
  value: {
    kind: "ready",
    freshness: { kind: "current" },
    bundle: {
      reviewId: ReviewId.make("r1"),
      binding: {
        worktreePath: "/work/atlas",
        branch: "fix/failures",
        headSha: "9f3c21a77d",
        treeHash: "4be07d2e11",
        dirty: false,
      },
      status: "passed",
      checks: CHECKS,
      startedAt: "2026-12-20T10:00:00.000Z",
      ...overrides,
    },
  },
});

export const SHOTS = [1, 2, 3, 4].map((index) => ({
  source: { kind: "remote" as const, url: `https://example.test/${index}.png` },
  alt: `Screenshot ${index}`,
  name: `Screenshot ${index}`,
}));

export const detail: ReviewDetail = {
  review: makeReview("r1", { seats: SEATS, status: "failed" }),
  findings: [voted("one", "high", [vote("claude")]), voted("two", "low", [vote("codex")])],
  messages: [],
  diffFiles: [FILE],
};
