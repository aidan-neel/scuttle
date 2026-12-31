import { describe, expect, test } from "bun:test";
import type { ProofBundle, ReviewProof } from "@scuttle/contracts";
import { ReviewId } from "@scuttle/shared/ids";
import { renderToStaticMarkup } from "react-dom/server";
import { canRunProof, checkResult, staleWarning } from "../../src/components/reviews/proofModel.ts";
import { ReviewProofView } from "../../src/components/reviews/ReviewProofCard.tsx";

const BUNDLE: ProofBundle = {
  reviewId: ReviewId.make("r1"),
  binding: {
    worktreePath: "/work/atlas-fix",
    branch: "fix/save",
    headSha: "abc1234def5678",
    treeHash: "t1",
    dirty: true,
  },
  status: "failed",
  checks: [
    {
      kind: "typecheck",
      directory: ".",
      command: "bun run typecheck",
      status: "passed",
      exitCode: 0,
      durationMs: 4_200,
      excerpt: "11 projects ok",
    },
    {
      kind: "test",
      directory: "apps/web",
      command: "bun test",
      status: "failed",
      exitCode: 1,
      durationMs: 65_000,
      excerpt: "1 fail: saves the draft",
    },
  ],
  startedAt: "2026-12-20T10:00:00.000Z",
  completedAt: "2026-12-20T10:01:10.000Z",
};
const ready = (
  freshness: Extract<ReviewProof, { kind: "ready" }>["freshness"] = { kind: "current" },
  bundle = BUNDLE,
): ReviewProof => ({ kind: "ready", bundle, freshness });

const render = (proof: ReviewProof, error: string | null = null) =>
  renderToStaticMarkup(
    <ReviewProofView
      state={{ kind: "ready", value: proof }}
      starting={false}
      error={error}
      onRun={() => undefined}
    />,
  );

describe("review proof", () => {
  test("shows the commit, checkout, exit status and the failing output", () => {
    const html = render(ready());
    expect(html).toContain("abc1234<");
    expect(html).toContain("fix/save");
    expect(html).toContain("atlas-fix");
    expect(html).toContain("With uncommitted changes");
    expect(html).toContain("Exit 1, 1m 5s");
    expect(html).toContain("1 fail: saves the draft");
    expect(html).not.toContain("11 projects ok");
    expect(html).toContain("Re-run proof");
    expect(html).not.toContain('role="status"');
  });

  test("warns when the code moved on after the proof", () => {
    expect(staleWarning(ready())).toBeNull();
    expect(render(ready({ kind: "stale", reason: "commit" }))).toContain(
      "New commits since this proof",
    );
    expect(render(ready({ kind: "stale", reason: "worktree" }))).toContain(
      "Files changed since this proof",
    );
  });

  test("runs only when there is a checkout to run in and nothing is running", () => {
    expect(canRunProof({ kind: "not-run" })).toBe(true);
    expect(canRunProof(ready({ kind: "stale", reason: "commit" }))).toBe(true);
    expect(canRunProof(ready({ kind: "stale", reason: "missing" }))).toBe(false);
    expect(canRunProof(ready({ kind: "current" }, { ...BUNDLE, status: "running" }))).toBe(false);
    expect(canRunProof({ kind: "unavailable", reason: "no-checks" })).toBe(false);
  });

  test("says why a proof cannot run and offers no button", () => {
    const html = render({ kind: "unavailable", reason: "not-checked-out" });
    expect(html).toContain("This commit is not checked out here");
    expect(html).not.toContain("<button");
  });

  test("keeps the evidence on show when a re-run fails to start", () => {
    const html = render(ready(), "Could not run the proof.");
    expect(html).toContain('role="alert"');
    expect(html).toContain("Typecheck");
  });

  test("names a check that ran out of time", () => {
    expect(
      checkResult({ kind: "test", directory: ".", command: "x", status: "timed-out", excerpt: "" }),
    ).toBe("Timed out");
  });
});
