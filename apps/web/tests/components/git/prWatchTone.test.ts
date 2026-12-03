import { describe, expect, it } from "bun:test";
import type { PrSnapshot } from "@scuttle/contracts";
import { watchTone } from "../../../src/components/git/prWatchTone.ts";

type Varying = Pick<PrSnapshot, "state" | "passedChecks" | "failedChecks" | "pendingChecks">;

const snapshot = (counts: Partial<Varying>): PrSnapshot => ({
  forge: "github",
  repo: "acme/widgets",
  number: 42,
  title: "Widgets",
  url: "https://github.com/acme/widgets/pull/42",
  state: "open",
  isDraft: false,
  headSha: "abc",
  headBranch: "feat",
  baseBranch: "main",
  mergeable: "mergeable",
  passedChecks: 0,
  failedChecks: 0,
  pendingChecks: 0,
  checks: [],
  comments: [],
  updatedAt: "2026-11-27T12:00:00Z",
  ...counts,
});

describe("watchTone", () => {
  it("does not call a PR with no checks passing", () => {
    expect(watchTone({ lastSnapshot: snapshot({}) })).toBe("none");
  });

  it("reports passing only when a check passed and none failed or is pending", () => {
    expect(watchTone({ lastSnapshot: snapshot({ passedChecks: 2 }) })).toBe("passed");
    expect(watchTone({ lastSnapshot: snapshot({ passedChecks: 2, failedChecks: 1 }) })).toBe(
      "failed",
    );
    expect(watchTone({ lastSnapshot: snapshot({ passedChecks: 2, pendingChecks: 1 }) })).toBe(
      "pending",
    );
  });

  it("shows the PR state once it is no longer open, and unknown before the first check", () => {
    expect(watchTone({ lastSnapshot: snapshot({ state: "merged" }) })).toBe("merged");
    expect(watchTone({})).toBe("unknown");
  });
});
