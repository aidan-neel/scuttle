import { describe, expect, it } from "bun:test";
import {
  type CompletionEvidence,
  expectsVerification,
  judgeCompletion,
} from "../../src/services/agent/completionCheck.ts";
import { foundPr } from "../support/completionProbes.ts";

const URL = "https://github.com/acme/widgets/pull/7";
const pr = { kind: "pr", role: "medium" } as const;
const task = { kind: "task", role: "medium" } as const;
const review = { kind: "task", role: "council" } as const;

const evidence = (overrides: Partial<CompletionEvidence> = {}): CompletionEvidence => ({
  diff: { kind: "known", commitsAhead: 2, uncommittedFiles: 0 },
  pr: foundPr(URL),
  ...overrides,
});

const reasonsOf = (delegation: { readonly kind: "pr" | "task" }, found: CompletionEvidence) => {
  const verdict = judgeCompletion(delegation, found);
  return verdict.kind === "verified" ? [] : verdict.reasons;
};

describe("completion checks", () => {
  it("check PR work and any work that claims a PR, and nothing else", () => {
    expect(expectsVerification(pr, undefined)).toBe(true);
    expect(expectsVerification(task, URL)).toBe(true);
    expect(expectsVerification(task, undefined)).toBe(false);
    expect(expectsVerification(review, URL)).toBe(false);
    expect(expectsVerification({ kind: "review", role: "small" }, URL)).toBe(false);
  });

  it("verify an open or merged PR with every check passing", () => {
    expect(judgeCompletion(pr, evidence())).toEqual({ kind: "verified", notes: [] });
    const merged = evidence({
      pr: foundPr(URL, { state: "merged" }),
    });
    expect(judgeCompletion(task, merged)).toEqual({ kind: "verified", notes: [] });
  });

  it("flag failed and unfinished checks", () => {
    const red = evidence({
      pr: foundPr(URL, { failedChecks: 2, pendingChecks: 1 }),
    });
    expect(reasonsOf(pr, red)).toEqual([
      `2 checks failed on ${URL}.`,
      `1 check on ${URL} had not finished, so they are not passing yet.`,
    ]);
  });

  it("flag a PR that conflicts with its base branch", () => {
    const conflicting = evidence({ pr: foundPr(URL, { mergeable: "conflicting" }) });
    expect(reasonsOf(pr, conflicting)).toEqual([`${URL} has merge conflicts with main.`]);
  });

  it("verify a green PR on a stale base, and say how far behind it is", () => {
    const stale = evidence({ pr: foundPr(URL, { base: { kind: "behind", commits: 3 } }) });
    expect(judgeCompletion(pr, stale)).toEqual({
      kind: "verified",
      notes: [
        `${URL} is green, but the base is 3 commits behind main. Update its branch and let CI run again before merging.`,
      ],
    });
  });

  it("flag a closed PR and a PR link that cannot be read", () => {
    const closed = evidence({
      pr: foundPr(URL, { state: "closed" }),
    });
    expect(reasonsOf(task, closed)).toEqual([`Its pull request ${URL} is closed without a merge.`]);
    const missing = evidence({ pr: { kind: "unreadable", url: URL, reason: "not found" } });
    expect(reasonsOf(task, missing)).toEqual([
      `Its pull request (${URL}) could not be read: not found`,
    ]);
  });

  it("flag PR work that links no PR and leaves no committed diff", () => {
    const empty = evidence({
      pr: { kind: "none", branch: "feat/widgets" },
      diff: { kind: "known", commitsAhead: 0, uncommittedFiles: 3 },
    });
    expect(reasonsOf(pr, empty)).toEqual([
      "No open pull request exists for its branch `feat/widgets`.",
      "It left 3 uncommitted files in its workspace.",
    ]);
    const nothing = evidence({
      pr: { kind: "none", branch: "feat/widgets" },
      diff: { kind: "known", commitsAhead: 0, uncommittedFiles: 0 },
    });
    expect(reasonsOf(pr, nothing)).toContain("Its branch has no changes against the base branch.");
  });

  it("does not hold an unreadable diff against the worker", () => {
    const unknown = evidence({ diff: { kind: "unknown", reason: "git failed" } });
    expect(judgeCompletion(pr, unknown)).toEqual({ kind: "verified", notes: [] });
  });
});
