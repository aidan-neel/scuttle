import { describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import {
  type CompletionEvidence,
  expectsVerification,
  judgeCompletion,
  waitForChecks,
} from "../../src/services/agent/completionCheck.ts";

const URL = "https://github.com/acme/widgets/pull/7";
const pr = { kind: "pr", role: "medium" } as const;
const task = { kind: "task", role: "medium" } as const;
const review = { kind: "task", role: "council" } as const;

const evidence = (overrides: Partial<CompletionEvidence> = {}): CompletionEvidence => ({
  diff: { kind: "known", commitsAhead: 2, uncommittedFiles: 0 },
  pr: { kind: "found", url: URL, state: "open", failedChecks: 0, pendingChecks: 0 },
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

  it("probes again while checks run and judges the result once they finish", async () => {
    const pending = evidence({
      pr: { kind: "found", url: URL, state: "open", failedChecks: 0, pendingChecks: 2 },
    });
    const answers = [pending, pending, evidence()];
    let calls = 0;
    const probe = () => Effect.sync(() => answers[Math.min(calls++, answers.length - 1)]!);
    const found = await Effect.runPromise(
      waitForChecks(probe, { totalMs: 5_000, pollMs: 1 })({
        cwd: ".",
        baseBranch: "main",
        prUrl: URL,
      }),
    );
    expect(calls).toBe(3);
    expect(judgeCompletion(pr, found)).toEqual({ kind: "verified" });
  });

  it("stops waiting on checks that never finish and reports them as not passing", async () => {
    const pending = evidence({
      pr: { kind: "found", url: URL, state: "open", failedChecks: 0, pendingChecks: 1 },
    });
    const found = await Effect.runPromise(
      waitForChecks(() => Effect.succeed(pending), { totalMs: 20, pollMs: 5 })({
        cwd: ".",
        baseBranch: "main",
        prUrl: URL,
      }),
    );
    expect(reasonsOf(pr, found)).toEqual([
      `1 check on ${URL} had not finished, so they are not passing yet.`,
    ]);
  });
});
