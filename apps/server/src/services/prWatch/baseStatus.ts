import type { PrBaseStatus, PrSnapshot } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { CommandRunner } from "../gitForge/processRunner.ts";
import { githubJson, githubRepoPath } from "./githubHttp.ts";
import { fetchPrSnapshot, type PrTarget, runCliJson } from "./prPolling.ts";
import type { PrPollingError } from "./prPollingError.ts";

const Comparison = Schema.Struct({ behind_by: Schema.Number });
const DivergedMr = Schema.Struct({ diverged_commits_count: Schema.Number });

export interface MergeabilityRetry {
  readonly times: number;
  readonly delayMs: number;
}

const DEFAULT_RETRY: MergeabilityRetry = { times: 2, delayMs: 3_000 };

const countCommitsBehind = (
  runner: CommandRunner,
  target: PrTarget,
  { baseBranch, headSha }: PrSnapshot,
): Effect.Effect<number, PrPollingError> => {
  if (target.forge === "gitlab") {
    const project = encodeURIComponent(target.repo);
    const path = `projects/${project}/merge_requests/${target.number}?include_diverged_commits_count=true`;
    return runCliJson(runner, target, ["glab", "api", path], DivergedMr, "glab api").pipe(
      Effect.map((mr) => mr.diverged_commits_count),
    );
  }
  // The first page carries every changed file's patch. The second has the counts without them.
  const comparison = `compare/${encodeURIComponent(baseBranch)}...${headSha}?per_page=1&page=2`;
  const label = `Comparing with ${baseBranch}`;
  const compared = target.github
    ? githubJson(
        target.github,
        "GET",
        `${githubRepoPath(target.repo)}/${comparison}`,
        Comparison,
        label,
      )
    : runCliJson(
        runner,
        target,
        ["gh", "api", `repos/${target.repo}/${comparison}`],
        Comparison,
        label,
      );
  return compared.pipe(Effect.map((result) => result.behind_by));
};

const readBaseStatus = (runner: CommandRunner, target: PrTarget, snapshot: PrSnapshot) =>
  countCommitsBehind(runner, target, snapshot).pipe(
    Effect.map((commits): PrBaseStatus =>
      commits > 0 ? { kind: "behind", commits } : { kind: "current" },
    ),
    Effect.catch((error) =>
      Effect.succeed<PrBaseStatus>({ kind: "unknown", reason: error.message }),
    ),
  );

const hasOpenVerdict = (snapshot: PrSnapshot) =>
  snapshot.state === "open" && snapshot.failedChecks === 0 && snapshot.pendingChecks === 0;

/** Adds what green checks do not show: whether an open PR conflicts with, or trails, its base. */
export const withBaseStatus = (
  runner: CommandRunner,
  target: PrTarget,
  first: PrSnapshot,
  retry: MergeabilityRetry = DEFAULT_RETRY,
): Effect.Effect<PrSnapshot> =>
  Effect.gen(function* () {
    let snapshot = first;
    // GitHub forgets mergeability when the base moves and works it out again after being asked.
    for (let attempt = 0; attempt < retry.times; attempt += 1) {
      if (!hasOpenVerdict(snapshot) || !isMergeabilityPending(snapshot)) break;
      yield* Effect.sleep(retry.delayMs);
      snapshot = yield* fetchPrSnapshot(runner, target).pipe(
        Effect.catch(() => Effect.succeed(snapshot)),
      );
    }
    if (!hasOpenVerdict(snapshot)) return snapshot;
    return { ...snapshot, base: yield* readBaseStatus(runner, target, snapshot) };
  });

const isMergeabilityPending = ({ forge, mergeable }: PrSnapshot) =>
  forge === "github" && mergeable === "unknown";
