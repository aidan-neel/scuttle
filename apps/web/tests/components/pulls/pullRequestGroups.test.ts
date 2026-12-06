import { describe, expect, test } from "bun:test";
import type { PullRequest, PullRequestStatus } from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";
import { makeThread } from "../../support/workspaceFixtures.ts";
import {
  findOriginThread,
  groupPullRequests,
  type PullRequestEntry,
  pullRequestGroupId,
  statusSummary,
} from "@/components/pulls/pullRequestGroups.ts";

const known = (
  overrides: Partial<Extract<PullRequestStatus, { kind: "known" }>> = {},
): PullRequestStatus => ({
  kind: "known",
  checks: { passed: 12, failed: 0, pending: 0 },
  mergeable: "mergeable",
  review: "none",
  additions: 257,
  deletions: 112,
  changedFiles: 9,
  ...overrides,
});

const pull = (overrides: Partial<PullRequest> = {}): PullRequest => ({
  number: 175,
  title: "perf(web): animate bot identicons on composited HTML layers",
  url: "https://github.com/acme/scuttle/pull/175",
  state: "open",
  isDraft: false,
  author: "aidan-neel",
  headBranch: "perf/identicon-layers",
  baseBranch: "main",
  updatedAt: "2026-12-04T10:00:00.000Z",
  status: known(),
  ...overrides,
});

const entry = (number: number, overrides: Partial<PullRequest> = {}): PullRequestEntry => ({
  key: `p1:${number}`,
  projectId: ProjectId.make("p1"),
  projectName: "scuttle",
  forge: "github",
  repo: "acme/scuttle",
  pull: pull({ number, ...overrides }),
});

describe("pullRequestGroupId", () => {
  test("puts a draft in Drafts even when its checks fail", () => {
    const status = known({ checks: { passed: 0, failed: 2, pending: 0 } });
    expect(pullRequestGroupId(pull({ isDraft: true, status }))).toBe("drafts");
  });

  test("puts a pull request without forge status in the Open group", () => {
    expect(pullRequestGroupId(pull({ status: { kind: "unknown" } }))).toBe("unknown");
  });

  test("needs fixes when a check failed, the branch conflicts, or changes were requested", () => {
    expect(
      pullRequestGroupId(pull({ status: known({ checks: { passed: 3, failed: 1, pending: 2 } }) })),
    ).toBe("fixes");
    expect(pullRequestGroupId(pull({ status: known({ mergeable: "conflicting" }) }))).toBe("fixes");
    expect(pullRequestGroupId(pull({ status: known({ review: "changes-requested" }) }))).toBe(
      "fixes",
    );
  });

  test("checks running when some checks are pending and none failed", () => {
    expect(
      pullRequestGroupId(pull({ status: known({ checks: { passed: 4, failed: 0, pending: 5 } }) })),
    ).toBe("running");
  });

  test("waits on review when checks pass but a review is still required", () => {
    expect(pullRequestGroupId(pull({ status: known({ review: "review-required" }) }))).toBe(
      "review",
    );
  });

  test("is ready to merge when checks pass and nothing blocks it", () => {
    expect(pullRequestGroupId(pull({ status: known({ review: "approved" }) }))).toBe("ready");
    expect(pullRequestGroupId(pull({ status: known({ mergeable: "unknown" }) }))).toBe("ready");
  });
});

describe("groupPullRequests", () => {
  test("orders groups by next action, drops empty groups, and sorts newest first", () => {
    const groups = groupPullRequests([
      entry(1, { isDraft: true }),
      entry(2, { updatedAt: "2026-12-01T00:00:00.000Z" }),
      entry(3, { status: known({ checks: { passed: 0, failed: 0, pending: 1 } }) }),
      entry(4, { updatedAt: "2026-12-03T00:00:00.000Z" }),
    ]);

    expect(groups.map((group) => group.id)).toEqual(["ready", "running", "drafts"]);
    expect(groups[0]?.entries.map((item) => item.pull.number)).toEqual([4, 2]);
  });
});

describe("statusSummary", () => {
  test("describes the blocking reason before the check count", () => {
    expect(
      statusSummary(pull({ status: known({ checks: { passed: 4, failed: 2, pending: 3 } }) })),
    ).toBe("2 checks failed");
    expect(statusSummary(pull({ status: known({ mergeable: "conflicting" }) }))).toBe(
      "Conflicts with main",
    );
    expect(
      statusSummary(pull({ status: known({ checks: { passed: 4, failed: 0, pending: 5 } }) })),
    ).toBe("4 of 9 checks passed");
    expect(statusSummary(pull({ status: known({ review: "approved" }) }))).toBe(
      "12 checks · Approved",
    );
    expect(
      statusSummary(pull({ status: known({ checks: { passed: 0, failed: 0, pending: 0 } }) })),
    ).toBe("No checks");
    expect(statusSummary(pull({ status: { kind: "unknown" } }))).toBe("Status unavailable");
  });
});

describe("findOriginThread", () => {
  const lead = makeThread("lead", {
    projectId: ProjectId.make("p1"),
    title: "Captain",
    branch: "perf/identicon-layers",
  });
  const worker = makeThread("worker", {
    projectId: ProjectId.make("p1"),
    title: "Ada",
    runtime: "worktree",
    branch: "scuttle/fix-login",
    worktreePath: "/work/scuttle-worktrees/fix-login",
  });

  test("names the worktree thread whose branch the pull request was opened from", () => {
    const opened = entry(176, { headBranch: "scuttle/fix-login" });
    expect(findOriginThread([lead, worker], opened)?.title).toBe("Ada");
  });

  test("names no thread for a pull request only a local thread's branch matches", () => {
    expect(findOriginThread([lead, worker], entry(175))).toBeUndefined();
  });

  test("names no thread from another project on the same branch", () => {
    const elsewhere = { ...worker, projectId: ProjectId.make("p2") };
    expect(findOriginThread([elsewhere], entry(176, { headBranch: "scuttle/fix-login" }))).toBe(
      undefined,
    );
  });
});
