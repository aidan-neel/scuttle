import { describe, expect, test } from "bun:test";
import {
  type MergeFacts,
  mergeAvailability,
  mergeButtonLabel,
} from "../../../src/components/pulls/pullMergeState.ts";

const facts = (overrides: Partial<MergeFacts> = {}): MergeFacts => ({
  state: "open",
  isDraft: false,
  mergeable: "mergeable",
  failedChecks: 0,
  pendingChecks: 0,
  headSha: "abc1234567",
  baseBranch: "main",
  ...overrides,
});

describe("mergeAvailability", () => {
  test("is ready to merge now when checks pass and nothing conflicts", () => {
    expect(mergeAvailability(facts())).toEqual({
      kind: "ready",
      auto: false,
      headSha: "abc1234567",
    });
  });

  test("offers auto-merge while checks are still running", () => {
    expect(mergeAvailability(facts({ pendingChecks: 2 }))).toMatchObject({
      kind: "ready",
      auto: true,
    });
  });

  test("blocks with a reason when checks fail", () => {
    expect(mergeAvailability(facts({ failedChecks: 2, pendingChecks: 1 }))).toEqual({
      kind: "blocked",
      title: "Checks failing",
      reason: "2 checks are failing. Fix them before merging.",
    });
    expect(mergeAvailability(facts({ failedChecks: 1 }))).toMatchObject({
      reason: "1 check is failing. Fix them before merging.",
    });
  });

  test("blocks a conflicting pull request even when checks fail too", () => {
    expect(mergeAvailability(facts({ mergeable: "conflicting", failedChecks: 3 }))).toEqual({
      kind: "blocked",
      title: "Merge conflicts",
      reason: "Resolve the conflicts with main before merging.",
    });
  });

  test("blocks drafts and an unknown head, waits while loading, hides once closed", () => {
    expect(mergeAvailability(facts({ isDraft: true }))).toMatchObject({ title: "Draft" });
    expect(mergeAvailability(facts({ headSha: "" }))).toMatchObject({ title: "Head unknown" });
    expect(mergeAvailability(null)).toEqual({ kind: "loading" });
    expect(mergeAvailability(facts({ state: "merged" }))).toEqual({ kind: "hidden" });
  });
});

describe("mergeButtonLabel", () => {
  test("names the method, or auto-merge while checks run", () => {
    expect(mergeButtonLabel("squash", false)).toBe("Squash and merge");
    expect(mergeButtonLabel("rebase", false)).toBe("Rebase and merge");
    expect(mergeButtonLabel("merge", false)).toBe("Merge");
    expect(mergeButtonLabel("squash", true)).toBe("Merge when ready");
  });
});
