import { describe, expect, test } from "bun:test";
import * as Schema from "effect/Schema";
import { ThreadWorktreeStatus } from "../src/worktree.ts";

const status = {
  attached: true,
  path: "/repo/worktrees/feature",
  branch: "feature",
  projectRoot: "/repo",
  startFromOriginDefault: true,
  dirty: false,
  ownedByThread: true,
  changedFileCount: 0,
  changedFiles: [],
  cwd: "/repo/worktrees/feature",
  movesAtNextTurn: false,
  restorable: false,
};

describe("ThreadWorktreeStatus", () => {
  test("decodes an attached worktree that is missing on disk", () => {
    const decoded = Schema.decodeUnknownSync(ThreadWorktreeStatus)({ ...status, exists: false });

    expect(decoded.attached).toBe(true);
    expect(decoded.exists).toBe(false);
  });

  test("rejects a status that does not say whether the checkout exists", () => {
    expect(() => Schema.decodeUnknownSync(ThreadWorktreeStatus)(status)).toThrow("exists");
  });
});
