import type { AgentDelegation, AgentModelRole } from "@scuttle/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type { CommandRunner } from "../gitForge/processRunner.ts";
import { fetchPrSnapshot, parsePrUrl } from "../prWatch/prPolling.ts";

export type DiffEvidence =
  | { readonly kind: "known"; readonly commitsAhead: number; readonly uncommittedFiles: number }
  | { readonly kind: "unknown"; readonly reason: string };

export type PrEvidence =
  | { readonly kind: "none" }
  | {
      readonly kind: "found";
      readonly url: string;
      readonly state: "open" | "closed" | "merged";
      readonly failedChecks: number;
      readonly pendingChecks: number;
    }
  | { readonly kind: "missing"; readonly url: string; readonly reason: string };

export interface CompletionEvidence {
  readonly diff: DiffEvidence;
  readonly pr: PrEvidence;
}

export type CompletionVerdict =
  | { readonly kind: "verified" }
  | { readonly kind: "needs_review"; readonly reasons: ReadonlyArray<string> };

export interface CompletionProbeInput {
  readonly cwd: string;
  readonly baseBranch: string;
  readonly prUrl: string | undefined;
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

const prReasons = (pr: PrEvidence, expectsPr: boolean): ReadonlyArray<string> => {
  switch (pr.kind) {
    case "none":
      return expectsPr ? ["It reported no pull request link."] : [];
    case "missing":
      return [`The pull request it linked (${pr.url}) could not be read: ${pr.reason}`];
    case "found":
      return [
        ...(pr.state === "closed" ? [`Its pull request ${pr.url} is closed without a merge.`] : []),
        ...(pr.failedChecks > 0
          ? [`${plural(pr.failedChecks, "check")} failed on ${pr.url}.`]
          : []),
        ...(pr.pendingChecks > 0
          ? [
              `${plural(pr.pendingChecks, "check")} on ${pr.url} had not finished, so they are not passing yet.`,
            ]
          : []),
      ];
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

const readPr = (runner: CommandRunner, input: CompletionProbeInput): Effect.Effect<PrEvidence> => {
  if (input.prUrl === undefined) return Effect.succeed({ kind: "none" });
  const url = input.prUrl;
  const target = parsePrUrl(url);
  if (target === null)
    return Effect.succeed({ kind: "missing", url, reason: "it is not a pull request URL." });
  return fetchPrSnapshot(runner, { ...target, cwd: input.cwd }).pipe(
    Effect.map((pr): PrEvidence => ({
      kind: "found",
      url,
      state: pr.state,
      failedChecks: pr.failedChecks,
      pendingChecks: pr.pendingChecks,
    })),
    Effect.catch((error) =>
      Effect.succeed<PrEvidence>({ kind: "missing", url, reason: error.message }),
    ),
  );
};

export interface ChecksWait {
  readonly totalMs: number;
  readonly pollMs: number;
}

export const DEFAULT_CHECKS_WAIT: ChecksWait = { totalMs: 10 * 60_000, pollMs: 20_000 };

const checksStillRunning = (evidence: CompletionEvidence) =>
  evidence.pr.kind === "found" && evidence.pr.pendingChecks > 0 && evidence.pr.failedChecks === 0;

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
  wait: ChecksWait = DEFAULT_CHECKS_WAIT,
): CompletionProbe =>
  waitForChecks(
    (input) => Effect.all({ diff: readDiff(runner, input), pr: readPr(runner, input) }),
    wait,
  );
