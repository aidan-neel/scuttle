import type { AgentDelegation, AgentModelRole, PrSnapshot } from "@scuttle/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type { CommandRunner } from "../gitForge/processRunner.ts";
import { findPrForBranch } from "../prWatch/branchPr.ts";
import type { GithubAccess } from "../prWatch/githubAccount.ts";
import { fetchPrSnapshot, parsePrUrl } from "../prWatch/prPolling.ts";

export type DiffEvidence =
  | { readonly kind: "known"; readonly commitsAhead: number; readonly uncommittedFiles: number }
  | { readonly kind: "unknown"; readonly reason: string };

export type PrEvidence =
  | { readonly kind: "none"; readonly branch: string }
  | { readonly kind: "lookup_failed"; readonly branch: string; readonly reason: string }
  | { readonly kind: "found"; readonly snapshot: PrSnapshot }
  | { readonly kind: "unreadable"; readonly url: string; readonly reason: string };

export interface CompletionEvidence {
  readonly diff: DiffEvidence;
  readonly pr: PrEvidence;
}

export type CompletionVerdict =
  | { readonly kind: "verified" }
  | { readonly kind: "needs_review"; readonly reasons: ReadonlyArray<string> };

export interface CompletionProbeInput {
  readonly cwd: string;
  readonly branch: string;
  readonly baseBranch: string;
  /** The PR the worker's report links. */
  readonly claimedPrUrl: string | undefined;
  /** The PR an earlier report from the same worker linked. */
  readonly knownPrUrl: string | undefined;
}

/** Never fails: what it cannot learn is reported as unknown. */
export type CompletionProbe = (input: CompletionProbeInput) => Effect.Effect<CompletionEvidence>;

const REVIEW_ROLES: ReadonlySet<AgentModelRole> = new Set(["review", "panel", "council"]);

// A reviewer links the PR it reviewed, which is not work of its own to verify.
export const expectsVerification = (
  delegation: Pick<AgentDelegation, "kind" | "role">,
  claimedPrUrl: string | undefined,
): boolean =>
  delegation.kind === "pr" ||
  (claimedPrUrl !== undefined &&
    delegation.kind !== "review" &&
    !REVIEW_ROLES.has(delegation.role));

const plural = (count: number, word: string) => `${count} ${word}${count === 1 ? "" : "s"}`;

const foundReasons = ({ url, state, failedChecks, pendingChecks }: PrSnapshot) => [
  ...(state === "closed" ? [`Its pull request ${url} is closed without a merge.`] : []),
  ...(failedChecks > 0 ? [`${plural(failedChecks, "check")} failed on ${url}.`] : []),
  ...(pendingChecks > 0
    ? [`${plural(pendingChecks, "check")} on ${url} had not finished, so they are not passing yet.`]
    : []),
];

const prReasons = (pr: PrEvidence, expectsPr: boolean): ReadonlyArray<string> => {
  switch (pr.kind) {
    case "none":
      return expectsPr ? [`No open pull request exists for its branch \`${pr.branch}\`.`] : [];
    case "lookup_failed":
      return expectsPr
        ? [
            `Scuttle could not look up the pull request for its branch \`${pr.branch}\`, so there may be one: ${pr.reason}`,
          ]
        : [];
    case "unreadable":
      return [`Its pull request (${pr.url}) could not be read: ${pr.reason}`];
    case "found":
      return foundReasons(pr.snapshot);
  }
};

const diffReasons = (diff: DiffEvidence, expectsDiff: boolean): ReadonlyArray<string> => {
  if (diff.kind === "unknown" || !expectsDiff) return [];
  return [
    ...(diff.commitsAhead === 0 && diff.uncommittedFiles === 0
      ? ["Its branch has no changes against the base branch."]
      : []),
    ...(diff.uncommittedFiles > 0
      ? [`It left ${plural(diff.uncommittedFiles, "uncommitted file")} in its workspace.`]
      : []),
  ];
};

// A PR already proves its diff, so the local diff is checked only for PR work without one.
export const judgeCompletion = (
  delegation: Pick<AgentDelegation, "kind">,
  evidence: CompletionEvidence,
): CompletionVerdict => {
  const isPr = delegation.kind === "pr";
  const hasPr = evidence.pr.kind === "found";
  const reasons = [...prReasons(evidence.pr, isPr), ...diffReasons(evidence.diff, isPr && !hasPr)];
  return reasons.length === 0 ? { kind: "verified" } : { kind: "needs_review", reasons };
};

const countLines = (text: string) => text.split("\n").filter((line) => line.trim() !== "").length;

const readDiff = (runner: CommandRunner, input: CompletionProbeInput) =>
  Effect.gen(function* () {
    const status = yield* runner(["git", "status", "--porcelain"], { cwd: input.cwd });
    const ahead = yield* runner(["git", "rev-list", "--count", `${input.baseBranch}..HEAD`], {
      cwd: input.cwd,
    });
    const commitsAhead = Number.parseInt(ahead.stdout.trim(), 10);
    if (status.exitCode !== 0 || ahead.exitCode !== 0 || !Number.isFinite(commitsAhead))
      return {
        kind: "unknown",
        reason: (status.stderr || ahead.stderr).trim() || "git failed",
      } satisfies DiffEvidence;
    return {
      kind: "known",
      commitsAhead,
      uncommittedFiles: countLines(status.stdout),
    } satisfies DiffEvidence;
  });

const readPrAt = (
  runner: CommandRunner,
  access: GithubAccess,
  url: string,
  cwd: string,
): Effect.Effect<PrEvidence> => {
  const target = parsePrUrl(url);
  if (target === null)
    return Effect.succeed({ kind: "unreadable", url, reason: "it is not a pull request URL." });
  return fetchPrSnapshot(runner, access.withGithub({ ...target, cwd })).pipe(
    Effect.map((snapshot): PrEvidence => ({ kind: "found", snapshot })),
    Effect.catch((error) =>
      Effect.succeed<PrEvidence>({ kind: "unreadable", url, reason: error.message }),
    ),
  );
};

const readPr = Effect.fn("completionCheck.readPr")(function* (
  runner: CommandRunner,
  access: GithubAccess,
  input: CompletionProbeInput,
) {
  const { cwd, claimedPrUrl, knownPrUrl } = input;
  if (claimedPrUrl !== undefined) return yield* readPrAt(runner, access, claimedPrUrl, cwd);

  // A worker can switch branches in its workspace, so its thread's branch can be out of date.
  const checkedOut = (yield* runner(["git", "branch", "--show-current"], { cwd })).stdout.trim();
  const branch = checkedOut && checkedOut !== input.baseBranch ? checkedOut : input.branch;
  const head = yield* runner(["git", "rev-parse", "HEAD"], { cwd });
  const headSha = head.exitCode === 0 ? head.stdout.trim() : null;
  const lookup = yield* findPrForBranch(runner, access, { cwd, branch, headSha }).pipe(
    Effect.result,
  );
  const url = (lookup._tag === "Success" ? lookup.success : null) ?? knownPrUrl;
  if (url !== undefined) return yield* readPrAt(runner, access, url, cwd);
  return lookup._tag === "Success"
    ? ({ kind: "none", branch } satisfies PrEvidence)
    : ({ kind: "lookup_failed", branch, reason: lookup.failure.message } satisfies PrEvidence);
});

export interface ChecksWait {
  readonly totalMs: number;
  readonly pollMs: number;
}

export const DEFAULT_CHECKS_WAIT: ChecksWait = { totalMs: 10 * 60_000, pollMs: 20_000 };

const checksStillRunning = (evidence: CompletionEvidence) =>
  evidence.pr.kind === "found" &&
  evidence.pr.snapshot.pendingChecks > 0 &&
  evidence.pr.snapshot.failedChecks === 0;

/** Probes again while the PR's checks are still running, so a fresh push is judged on its result. */
export const waitForChecks =
  (probe: CompletionProbe, wait: ChecksWait): CompletionProbe =>
  (input) =>
    Effect.gen(function* () {
      const deadline = (yield* Clock.currentTimeMillis) + wait.totalMs;
      let evidence = yield* probe(input);
      while (checksStillRunning(evidence) && (yield* Clock.currentTimeMillis) < deadline) {
        yield* Effect.sleep(wait.pollMs);
        evidence = yield* probe(input);
      }
      return evidence;
    });

export const makeCompletionProbe = (
  runner: CommandRunner,
  access: GithubAccess,
  wait: ChecksWait = DEFAULT_CHECKS_WAIT,
): CompletionProbe =>
  waitForChecks(
    (input) => Effect.all({ diff: readDiff(runner, input), pr: readPr(runner, access, input) }),
    wait,
  );
