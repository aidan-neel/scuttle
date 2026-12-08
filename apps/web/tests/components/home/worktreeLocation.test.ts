/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import type { WorktreeInfo } from "@scuttle/contracts";
import {
  checkoutCreateFields,
  defaultCheckoutChoice,
} from "../../../src/components/home/NewThreadCheckout.tsx";
import {
  linkedWorktrees,
  worktreeRemovability,
} from "../../../src/components/home/locationSwitcherModel.ts";
import { planBranchChange } from "../../../src/components/home/useThreadLocationControls.ts";
import { worktreeLabel } from "../../../src/lib/worktreeLabel.ts";
import {
  setupFailed,
  setupFailureReason,
  setupOutputExcerpt,
} from "../../../src/components/home/WorktreeSetupNotice.tsx";

const worktree = (path: string, overrides: Partial<WorktreeInfo> = {}): WorktreeInfo => ({
  path,
  branch: `scuttle/${worktreeLabel(path)}`,
  head: "abc1234def",
  isMain: false,
  isBare: false,
  ...overrides,
});

describe("planBranchChange", () => {
  const idle = { branch: "main", status: { kind: "idle" as const } };
  const running = {
    branch: "main",
    status: {
      kind: "running" as const,
      startedAt: "2026-11-29T10:00:00.000Z",
      phase: "working" as const,
    },
  };

  test("checks out live when the thread is idle", () => {
    expect(planBranchChange(idle, "feature", false)).toBe("checkout");
  });

  test("defers to the next turn while the agent is running", () => {
    expect(planBranchChange(running, "feature", false)).toBe("defer");
  });

  test("skips no-op or blocked changes", () => {
    expect(planBranchChange(idle, "main", false)).toBe("skip");
    expect(planBranchChange(idle, "feature", true)).toBe("skip");
  });
});

describe("new thread checkout", () => {
  const fresh = { kind: "new-worktree", name: null, startFromOrigin: null } as const;

  test("defaults git projects to a new worktree", () => {
    expect(defaultCheckoutChoice({ isGitRepo: true })).toEqual(fresh);
    expect(defaultCheckoutChoice({ isGitRepo: false })).toEqual({ kind: "local" });
    expect(defaultCheckoutChoice(null)).toEqual({ kind: "local" });
  });

  test("maps each choice to create-thread fields", () => {
    const existing = worktree("/wt/scut-42", { branch: "scuttle/scut-42" });
    expect(checkoutCreateFields({ kind: "local" }, "main", null)).toEqual({
      runtime: "local",
      branch: "main",
    });
    expect(checkoutCreateFields(fresh, "main", existing)).toEqual({
      runtime: "worktree",
      branch: "main",
    });
    expect(
      checkoutCreateFields({ kind: "existing-worktree", path: "/wt/scut-42" }, "main", existing),
    ).toEqual({ runtime: "worktree", branch: "scuttle/scut-42", worktreePath: "/wt/scut-42" });
    expect(
      checkoutCreateFields({ kind: "existing-worktree", path: "/wt/gone" }, "main", null),
    ).toEqual({ runtime: "worktree", branch: "main" });
  });

  test("passes a named branch and the origin choice for a new worktree", () => {
    const named = { kind: "new-worktree", name: "perf/scroll", startFromOrigin: false } as const;
    expect(checkoutCreateFields(named, "main", null)).toEqual({
      runtime: "worktree",
      branch: "main",
      worktreeBranch: "perf/scroll",
      startFromOrigin: false,
    });
  });
});

describe("worktree lists", () => {
  const list = [
    worktree("/repo", { isMain: true, branch: "main" }),
    worktree("/wt/a"),
    worktree("/wt/b", { isDirty: true }),
    worktree("/wt/bare", { isBare: true }),
  ];

  test("lists only linked worktrees, never the main checkout or a bare repo", () => {
    expect(linkedWorktrees(list).map((entry) => entry.path)).toEqual(["/wt/a", "/wt/b"]);
  });

  test("blocks removing the main checkout or the current thread's worktree", () => {
    expect(worktreeRemovability(list[0] ?? worktree("/x"), null)).toMatchObject({
      kind: "blocked",
      reason: "Main checkout",
    });
    expect(worktreeRemovability(worktree("/wt/a"), "/wt/a")).toMatchObject({
      kind: "blocked",
      reason: "In use",
    });
  });

  test("allows a plain remove for a clean worktree no thread uses", () => {
    expect(worktreeRemovability(worktree("/wt/c"), "/wt/a")).toEqual({ kind: "removable" });
  });

  test("requires a forced remove for a dirty worktree no thread uses", () => {
    expect(worktreeRemovability(worktree("/wt/b", { isDirty: true }), "/wt/a")).toMatchObject({
      kind: "needs-force",
      reason: "Uncommitted",
    });
  });

  test("keeps a dirty worktree blocked while a thread uses it", () => {
    const dirtyInUse = worktree("/wt/e", { isDirty: true, usedBy: ["Fix login"] });
    expect(worktreeRemovability(dirtyInUse, "/wt/a")).toMatchObject({
      kind: "blocked",
      reason: "In use",
    });
    expect(worktreeRemovability(worktree("/wt/a", { isDirty: true }), "/wt/a").kind).toBe(
      "blocked",
    );
    expect(
      worktreeRemovability(worktree("/repo", { isMain: true, isDirty: true }), null).kind,
    ).toBe("blocked");
  });

  test("blocks removing a worktree another thread uses and names that thread", () => {
    const state = worktreeRemovability(worktree("/wt/d", { usedBy: ["Fix login"] }), "/wt/a");
    expect(state).toMatchObject({ kind: "blocked", reason: "In use" });
    expect(state.kind === "blocked" ? state.detail : "").toContain('"Fix login"');
  });

  test("labels worktrees by their folder name", () => {
    expect(worktreeLabel("/home/me/.scuttle/worktrees/scuttle/add-history-1a2b")).toBe(
      "add-history-1a2b",
    );
    expect(worktreeLabel("C:\\wt\\scut-42\\")).toBe("scut-42");
  });
});

describe("worktree setup notice", () => {
  const setup = { script: "exit 2", exitCode: 2, timedOut: false, durationMs: 1200, output: "" };

  test("treats a non-zero exit or a timeout as a failure", () => {
    expect(setupFailed(undefined)).toBe(false);
    expect(setupFailed({ ...setup, exitCode: 0 })).toBe(false);
    expect(setupFailed(setup)).toBe(true);
    expect(setupFailed({ ...setup, exitCode: null, timedOut: true })).toBe(true);
  });

  test("describes the exit code or timeout", () => {
    expect(setupFailureReason(setup)).toBe("failed with exit code 2");
    expect(setupFailureReason({ ...setup, exitCode: null, timedOut: true })).toBe(
      "timed out after 1s",
    );
    expect(setupFailureReason({ ...setup, exitCode: null })).toBe("could not start");
  });

  test("keeps the last lines of the output", () => {
    const output = Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join("\n");
    expect(setupOutputExcerpt(`${output}\n`).split("\n")).toEqual(
      Array.from({ length: 8 }, (_, i) => `line ${i + 5}`),
    );
  });
});
