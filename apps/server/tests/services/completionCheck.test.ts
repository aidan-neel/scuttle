import { describe, expect, it } from "bun:test";
import {
  type CompletionEvidence,
  expectsVerification,
  judgeCompletion,
} from "../../src/services/agent/completionCheck.ts";

const URL = "https://github.com/acme/widgets/pull/7";
const pr = { kind: "pr" } as const;
const task = { kind: "task" } as const;

const evidence = (overrides: Partial<CompletionEvidence> = {}): CompletionEvidence => ({
  diff: { kind: "known", commitsAhead: 2, uncommittedFiles: 0 },
  pr: { kind: "found", url: URL, state: "open", failedChecks: 0, pendingChecks: 0 },
  ...overrides,
});

const reasonsOf = (delegation: typeof pr | typeof task, found: CompletionEvidence) => {
  const verdict = judgeCompletion(delegation, found);
  return verdict.kind === "verified" ? [] : verdict.reasons;
};

describe("completion checks", () => {
  it("check PR work and any work that claims a PR, and nothing else", () => {
    expect(expectsVerification(pr, undefined)).toBe(true);
    expect(expectsVerification(task, URL)).toBe(true);
    expect(expectsVerification(task, undefined)).toBe(false);
  });

  it("verify an open or merged PR with every check passing", () => {
    expect(judgeCompletion(pr, evidence())).toEqual({ kind: "verified" });
    const merged = evidence({
      pr: { kind: "found", url: URL, state: "merged", failedChecks: 0, pendingChecks: 0 },
    });
    expect(judgeCompletion(task, merged)).toEqual({ kind: "verified" });
  });

  it("flag failed and unfinished checks", () => {
    const red = evidence({
      pr: { kind: "found", url: URL, state: "open", failedChecks: 2, pendingChecks: 1 },
    });
    expect(reasonsOf(pr, red)).toEqual([
      `2 checks failed on ${URL}.`,
      `1 check on ${URL} had not finished, so they are not passing yet.`,
    ]);
  });

  it("flag a closed PR and a PR link that cannot be read", () => {
    const closed = evidence({
      pr: { kind: "found", url: URL, state: "closed", failedChecks: 0, pendingChecks: 0 },
    });
    expect(reasonsOf(task, closed)).toEqual([`Its pull request ${URL} is closed without a merge.`]);
    const missing = evidence({ pr: { kind: "missing", url: URL, reason: "not found" } });
    expect(reasonsOf(task, missing)).toEqual([
      `The pull request it linked (${URL}) could not be read: not found`,
    ]);
  });

  it("flag PR work that links no PR and leaves no committed diff", () => {
    const empty = evidence({
      pr: { kind: "none" },
      diff: { kind: "known", commitsAhead: 0, uncommittedFiles: 3 },
    });
    expect(reasonsOf(pr, empty)).toEqual([
      "It reported no pull request link.",
      "It left 3 uncommitted files in its workspace.",
    ]);
    const nothing = evidence({
      pr: { kind: "none" },
      diff: { kind: "known", commitsAhead: 0, uncommittedFiles: 0 },
    });
    expect(reasonsOf(pr, nothing)).toContain("Its branch has no changes against the base branch.");
  });

  it("does not hold an unreadable diff against the worker", () => {
    const unknown = evidence({ diff: { kind: "unknown", reason: "git failed" } });
    expect(judgeCompletion(pr, unknown)).toEqual({ kind: "verified" });
  });
});
