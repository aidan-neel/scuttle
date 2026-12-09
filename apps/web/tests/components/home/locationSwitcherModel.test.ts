/// <reference types="bun" />
import { describe, expect, test } from "bun:test";
import type { GitBranchInfo, WorktreeInfo } from "@scuttle/contracts";
import {
  branchHolders,
  capRows,
  defaultBaseBranch,
  filterBranches,
  filterWorktrees,
  handoffRequest,
  isNewWorktreeChord,
  newWorktreeShortcut,
  typedWorktreeBranch,
  worktreePathPreview,
} from "../../../src/components/home/locationSwitcherModel.ts";

const branch = (name: string, flags: Partial<GitBranchInfo> = {}): GitBranchInfo => ({
  name,
  isCurrent: false,
  isDefault: false,
  isWorktree: false,
  ...flags,
});

const BRANCHES = [
  branch("main", { isDefault: true }),
  branch("feat/pr-sidebar-motion", { isCurrent: true }),
  branch("perf/thread-list-hill", { isWorktree: true }),
];

const WORKTREES: ReadonlyArray<WorktreeInfo> = [
  { path: "/repo", branch: "main", head: "abc", isMain: true, isBare: false },
  {
    path: "/wt/scuttle/t3-perf-hill",
    branch: "perf/thread-list-hill",
    head: "abc",
    isMain: false,
    isBare: false,
  },
];

describe("filtering", () => {
  test("matches worktrees by folder name or branch, ignoring case", () => {
    expect(filterWorktrees(WORKTREES, "PERF-HILL").map((entry) => entry.path)).toEqual([
      "/wt/scuttle/t3-perf-hill",
    ]);
    expect(filterWorktrees(WORKTREES, "thread-list")).toHaveLength(1);
    expect(filterWorktrees(WORKTREES, "  ")).toHaveLength(2);
  });

  test("matches branches by any part of the name", () => {
    expect(filterBranches(BRANCHES, "sidebar").map((b) => b.name)).toEqual([
      "feat/pr-sidebar-motion",
    ]);
  });
});

describe("typed worktree branch", () => {
  test("offers a new branch for a query that names nothing that exists", () => {
    expect(typedWorktreeBranch("perf/sidebar-scroll", BRANCHES, WORKTREES)).toBe(
      "perf/sidebar-scroll",
    );
  });

  test("turns spaces into dashes", () => {
    expect(typedWorktreeBranch(" fix login  redirect ", BRANCHES, WORKTREES)).toBe(
      "fix-login-redirect",
    );
  });

  test("offers nothing for an empty query or an exact branch or worktree match", () => {
    expect(typedWorktreeBranch("   ", BRANCHES, WORKTREES)).toBeNull();
    expect(typedWorktreeBranch("main", BRANCHES, WORKTREES)).toBeNull();
    expect(typedWorktreeBranch("t3-perf-hill", BRANCHES, WORKTREES)).toBeNull();
  });
});

describe("branch holders", () => {
  test("names the linked worktree that has a branch checked out", () => {
    expect(branchHolders(WORKTREES).get("perf/thread-list-hill")?.path).toBe(
      "/wt/scuttle/t3-perf-hill",
    );
  });

  test("ignores the main checkout, which the local tab is switching", () => {
    const holders = branchHolders(WORKTREES);

    expect(holders.get("main")).toBeUndefined();
    expect(holders.get("feat/pr-sidebar-motion")).toBeUndefined();
  });

  test("keeps the first worktree when two list the same branch", () => {
    const twin = { ...WORKTREES[1]!, path: "/wt/scuttle/twin" };

    expect(branchHolders([...WORKTREES, twin]).get("perf/thread-list-hill")?.path).toBe(
      "/wt/scuttle/t3-perf-hill",
    );
  });
});

describe("row cap", () => {
  const rows = Array.from({ length: 130 }, (_, index) => index);

  test("keeps every row at or under the limit", () => {
    expect(capRows(rows.slice(0, 100))).toEqual({ rows: rows.slice(0, 100), hidden: 0 });
  });

  test("shows the first 100 rows and counts the rest", () => {
    const capped = capRows(rows);

    expect(capped.rows).toHaveLength(100);
    expect(capped.rows.at(-1)).toBe(99);
    expect(capped.hidden).toBe(30);
  });
});

describe("default base branch", () => {
  test("prefers the default branch, then the current one, then the fallback", () => {
    expect(defaultBaseBranch(BRANCHES, "x")).toBe("main");
    expect(defaultBaseBranch([branch("dev", { isCurrent: true })], "x")).toBe("dev");
    expect(defaultBaseBranch([], "trunk")).toBe("trunk");
  });
});

describe("worktree path preview", () => {
  test("mirrors the server layout with slugs and an id suffix", () => {
    expect(
      worktreePathPreview({
        root: "/home/me/.scuttle/worktrees/",
        projectPath: "/home/me/code/Scuttle",
        name: "perf/sidebar-scroll",
      }),
    ).toBe("/home/me/.scuttle/worktrees/scuttle/perf-sidebar-scroll-…");
  });

  test("leaves the folder open when no name is typed", () => {
    expect(worktreePathPreview({ root: "/wt", projectPath: "/code/app", name: " " })).toBe(
      "/wt/app/…",
    );
  });
});

describe("handoff request", () => {
  const request = { name: "perf/x", base: "main", startFromOrigin: false, bringChanges: false };

  test("carries uncommitted changes from local HEAD with no base ref", () => {
    expect(
      handoffRequest({ ...request, bringChanges: true, startFromOrigin: true }, "main"),
    ).toEqual({ branch: "perf/x", startFromOrigin: false });
  });

  test("starts clean from the named local base", () => {
    expect(handoffRequest({ ...request, base: "dev" }, "main")).toEqual({
      branch: "perf/x",
      baseRef: "dev",
      startFromOrigin: false,
    });
  });

  test("lets the server resolve origin for the thread's own branch", () => {
    expect(handoffRequest({ ...request, startFromOrigin: true }, "main")).toEqual({
      branch: "perf/x",
      startFromOrigin: true,
    });
  });

  test("names origin explicitly for any other base, and omits an empty name", () => {
    expect(handoffRequest({ ...request, name: "", startFromOrigin: true }, null)).toEqual({
      baseRef: "origin/main",
      startFromOrigin: false,
    });
  });
});

describe("new worktree shortcut", () => {
  const key = (init: Partial<KeyboardEventInit> = {}) => ({
    code: "KeyN",
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    shiftKey: false,
    ...init,
  });

  test("uses ⌘N or Ctrl+N in the desktop app", () => {
    const mac = { isMac: true, isDesktop: true };
    const pc = { isMac: false, isDesktop: true };
    expect(newWorktreeShortcut(mac)).toBe("⌘N");
    expect(newWorktreeShortcut(pc)).toBe("Ctrl+N");
    expect(isNewWorktreeChord(key({ metaKey: true }), mac)).toBe(true);
    expect(isNewWorktreeChord(key({ ctrlKey: true }), pc)).toBe(true);
    expect(isNewWorktreeChord(key({ ctrlKey: true }), mac)).toBe(false);
    expect(isNewWorktreeChord(key({ ctrlKey: true, shiftKey: true }), pc)).toBe(false);
  });

  test("uses Alt+N on the web, where browsers keep Ctrl+N for a new window", () => {
    const web = { isMac: false, isDesktop: false };
    expect(newWorktreeShortcut(web)).toBe("Alt+N");
    expect(newWorktreeShortcut({ isMac: true, isDesktop: false })).toBe("⌥N");
    expect(isNewWorktreeChord(key({ altKey: true }), web)).toBe(true);
    expect(isNewWorktreeChord(key({ ctrlKey: true }), web)).toBe(false);
    expect(isNewWorktreeChord(key({ altKey: true, code: "KeyM" }), web)).toBe(false);
  });
});
