import type { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import * as Effect from "effect/Effect";
import { canonicalPath, isInsideDir, refExists, runGit } from "./gitWorktree.ts";
import { isOwnedWorktree } from "./worktreeSettings.ts";

export const findRestoreBlocker = Effect.fn("worktree.findRestoreBlocker")(function* (input: {
  readonly db: Database;
  readonly repoRoot: string;
  readonly managedRoot: string;
  readonly worktreePath: string;
  readonly branch: string;
}) {
  const { repoRoot, worktreePath, branch } = input;
  if (NodeFS.existsSync(worktreePath)) return `${worktreePath} still exists.`;
  if (!isOwnedWorktree(input.db, worktreePath) && !isInsideDir(worktreePath, input.managedRoot)) {
    return `${worktreePath} was attached from outside Scuttle, so Scuttle won't recreate it. Move the thread to a new worktree or attach another one.`;
  }
  if (branch.length === 0 || !(yield* refExists(repoRoot, `refs/heads/${branch}`))) {
    return `Branch "${branch}" no longer exists. Move the thread to a new worktree instead.`;
  }
  const holders = yield* runGit(repoRoot, [
    "for-each-ref",
    "--format=%(worktreepath)",
    `refs/heads/${branch}`,
  ]);
  const holder = holders.stdout.trim();
  if (holder.length > 0 && canonicalPath(holder) !== canonicalPath(worktreePath)) {
    return `Branch "${branch}" is checked out at ${holder}. Attach that worktree or move to a new one.`;
  }
  return null;
});
