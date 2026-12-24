import type { PrSnapshot } from "@scuttle/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import type { CompletionEvidence } from "./completionCheck.ts";

export interface ChecksWait {
  /** How long after the worker's report its PR's checks may keep running. */
  readonly totalMs: number;
  /** How long after the report a PR in a repository with CI may still show no checks. */
  readonly startMs: number;
  readonly pollMs: number;
}

export const DEFAULT_CHECKS_WAIT: ChecksWait = {
  totalMs: 30 * 60_000,
  startMs: 2 * 60_000,
  pollMs: 20_000,
};

type ChecksProgress = "running" | "not_started" | "unknown" | "finished";

// Waiting longer cannot clear these. GitHub also starts no checks on a PR with conflicts.
const isFinal = ({ state, failedChecks, mergeable }: PrSnapshot): boolean =>
  state !== "open" || failedChecks > 0 || mergeable === "conflicting";

const checksProgress = ({ pr }: CompletionEvidence): ChecksProgress => {
  if (pr.kind === "unreadable" || pr.kind === "lookup_failed") return "unknown";
  if (pr.kind === "none") return "finished";
  const { checks, pendingChecks } = pr.snapshot;
  if (isFinal(pr.snapshot)) return "finished";
  if (pendingChecks > 0) return "running";
  return checks.length === 0 && pr.hasCi ? "not_started" : "finished";
};

export interface ChecksHold {
  readonly look: Effect.Effect<CompletionEvidence>;
  /** When the worker reported. The limits count from here, so a restart does not extend them. */
  readonly reportedAtMs: number;
  /** True when the server restarted during an earlier hold of the same report. */
  readonly resumed: boolean;
  readonly isCurrent: () => boolean;
  readonly wait: ChecksWait;
}

/** Looks until the PR's checks finish, one fails, the time is up, or the worker runs again. */
export const holdForChecks = ({ look, reportedAtMs, resumed, isCurrent, wait }: ChecksHold) =>
  Effect.gen(function* () {
    let evidence = yield* look;
    let hasWaited = resumed;
    let isConfirmed = !resumed;

    while (isCurrent()) {
      const progress = checksProgress(evidence);
      const elapsedMs = (yield* Clock.currentTimeMillis) - reportedAtMs;
      // Jobs that need other jobs appear only once those finish, so one more look confirms the end.
      const shouldConfirm =
        progress === "finished" &&
        !isConfirmed &&
        !(evidence.pr.kind === "found" && isFinal(evidence.pr.snapshot));
      const shouldWait =
        progress === "running" ||
        shouldConfirm ||
        (progress === "unknown" && hasWaited) ||
        (progress === "not_started" && elapsedMs < wait.startMs);
      if (!shouldWait || elapsedMs >= wait.totalMs) break;

      isConfirmed = shouldConfirm;
      hasWaited = true;
      yield* Effect.sleep(wait.pollMs);
      evidence = yield* look;
    }
    return evidence;
  });
