import { describe, expect, test } from "bun:test";
import type { ProofCheck, ReviewProof, WorktreeSlot } from "@scuttle/contracts";
import { ReviewId } from "@scuttle/shared/ids";
import { reviewThread } from "../../../src/components/reviews/reviewThread.ts";
import { latestReviews, slotFor, workProof } from "../../../src/components/work/workFacts.ts";
import { makeReview } from "../../reviews/reviewFixtures.ts";
import { makeThread } from "../../support/workspaceFixtures.ts";

const PATH = "/work/atlas-1";
const thread = makeThread("t1", { runtime: "worktree", branch: "fix/save", worktreePath: PATH });

const slot = (path: string, number: number): WorktreeSlot => ({
  slot: number,
  port: 4000 + number * 10,
  portCount: 10,
  path,
  workspaceName: "atlas-1",
  rootPath: "/repo",
  projectId: thread.projectId,
});

const check = (kind: ProofCheck["kind"], status: ProofCheck["status"]): ProofCheck => ({
  kind,
  status,
  directory: ".",
  command: `bun run ${kind}`,
  excerpt: "",
});

const proof = (
  status: "running" | "passed" | "failed" | "interrupted",
  checks: ReadonlyArray<ProofCheck> = [],
  freshness: Extract<ReviewProof, { kind: "ready" }>["freshness"] = { kind: "current" },
): ReviewProof => ({
  kind: "ready",
  freshness,
  bundle: {
    reviewId: ReviewId.make("r1"),
    binding: {
      worktreePath: PATH,
      branch: "fix/save",
      headSha: "abc",
      treeHash: "def",
      dirty: false,
    },
    status,
    checks,
    startedAt: "2026-12-20T10:00:00.000Z",
  },
});

describe("slotFor", () => {
  test("finds the slot of the thread's own folder and its first port", () => {
    expect(slotFor(thread, [slot("/work/other", 1), slot(PATH, 2)])).toEqual({
      slot: 2,
      ports: [4020],
    });
    expect(slotFor(thread, [])).toBeNull();
    expect(slotFor(undefined, [slot(PATH, 2)])).toBeNull();
  });
});

describe("latestReviews", () => {
  test("takes the newest review of a worktree and skips shared checkouts", () => {
    const reviews = [
      makeReview("old", { worktreePath: PATH, createdAt: "2026-12-20T10:00:00.000Z" }),
      makeReview("new", { worktreePath: PATH, createdAt: "2026-12-20T11:00:00.000Z" }),
    ];
    const found = latestReviews([thread, makeThread("local", { cwd: PATH })], reviews);
    expect([...found].map(([id, review]) => [id, review.id as string])).toEqual([["t1", "new"]]);
  });
});

describe("workProof", () => {
  test("names the one check that failed, or counts them", () => {
    const tests = check("test", "failed");
    expect(workProof(proof("failed", [check("lint", "passed"), tests]))?.label).toBe(
      "Tests failed",
    );
    expect(workProof(proof("failed", [check("lint", "timed-out"), tests]))?.label).toBe(
      "2 checks failed",
    );
  });

  test("shows running and passed checks", () => {
    expect(workProof(proof("running"))?.outcome).toBe("running");
    expect(workProof(proof("passed"))?.outcome).toBe("passed");
  });

  test("never shows evidence that no longer covers the files", () => {
    expect(workProof(proof("passed", [], { kind: "stale", reason: "worktree" }))).toBeNull();
    expect(workProof(proof("interrupted"))).toBeNull();
    expect(workProof({ kind: "not-run" })).toBeNull();
    expect(workProof(undefined)).toBeNull();
  });
});

describe("reviewThread", () => {
  test("matches the reviewed folder first, then the branch in the same project", () => {
    const review = makeReview("r1", {
      projectId: thread.projectId,
      target: { kind: "branch", baseRef: "main", headRef: "fix/save" },
    });
    const twin = makeThread("t2", { runtime: "worktree", branch: "other", worktreePath: "/w/2" });

    expect(reviewThread([twin, thread], review)?.id).toBe(thread.id);
    expect(reviewThread([twin, thread], { ...review, worktreePath: "/w/2" })?.id).toBe(twin.id);
    expect(reviewThread([twin], review)).toBeNull();
    expect(reviewThread([makeThread("t3", { branch: "fix/save" })], review)).toBeNull();
  });
});
