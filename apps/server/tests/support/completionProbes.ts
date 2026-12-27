import type { PrSnapshot } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import type {
  CompletionEvidence,
  CompletionProbe,
} from "../../src/services/agent/completionCheck.ts";

export const prSnapshot = (url: string, overrides: Partial<PrSnapshot> = {}): PrSnapshot => ({
  forge: "github",
  repo: "acme/widgets",
  number: Number(url.split("/").at(-1)),
  title: "feat: widgets",
  url,
  state: "open",
  isDraft: false,
  headSha: "abc1234567890",
  headBranch: "feat/widgets",
  baseBranch: "main",
  mergeable: "mergeable",
  passedChecks: 1,
  failedChecks: 0,
  pendingChecks: 0,
  checks: [{ name: "test", status: "passed" }],
  comments: [],
  updatedAt: "2026-12-01T00:00:00Z",
  ...overrides,
});

export const foundPr = (url: string, overrides: Partial<PrSnapshot> = {}) => ({
  kind: "found" as const,
  hasCi: false,
  snapshot: prSnapshot(url, overrides),
});

/** Reports a real diff and, for a claimed PR, an open one with every check passing. */
export const passingProbe: CompletionProbe = (input) =>
  Effect.succeed<CompletionEvidence>({
    diff: { kind: "known", commitsAhead: 1, uncommittedFiles: 0 },
    pr:
      input.claimedPrUrl === undefined
        ? { kind: "none", branch: input.branch }
        : foundPr(input.claimedPrUrl),
  });

export const makeScriptedProbe = (initial: CompletionEvidence) => {
  let evidence = initial;
  const calls: Array<Parameters<CompletionProbe>[0]> = [];
  const probe: CompletionProbe = (input) =>
    Effect.sync(() => {
      calls.push(input);
      return evidence;
    });
  return {
    probe,
    calls,
    set: (next: CompletionEvidence) => {
      evidence = next;
    },
  };
};
