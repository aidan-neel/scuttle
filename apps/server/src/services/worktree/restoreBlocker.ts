import type { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import * as Effect from "effect/Effect";
import { canonicalPath, fromGitPath, isInsideDir, refExists, runGit } from "./gitWorktree.ts";
import { isOwnedWorktree } from "./worktreeSettings.ts";

const isWorktreeLine = (line: string, path: string) =>
  line.startsWith("worktree ") && canonicalPath(line.slice(9)) === canonicalPath(path);

const isLocked = (porcelain: string, path: string) => {
  const entry = porcelain
    .split(/\r?\n\r?\n/)
    .map((block) => block.split(/\r?\n/))
    .find((lines) => lines.some((line) => isWorktreeLine(line, path)));
  return entry?.some((line) => line === "locked" || line.startsWith("locked ")) ?? false;
};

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
  const registered = yield* runGit(repoRoot, ["worktree", "list", "--porcelain"]);
  if (isLocked(registered.stdout, worktreePath)) {
    return `${worktreePath} is locked in Git. Run \`git worktree unlock ${worktreePath}\` first, or move to a new worktree.`;
  }
  const holders = yield* runGit(repoRoot, [
    "for-each-ref",
    "--format=%(worktreepath)",
    `refs/heads/${branch}`,
  ]);
  const holder = fromGitPath(holders.stdout.trim());
  if (holder.length > 0 && canonicalPath(holder) !== canonicalPath(worktreePath)) {
    return `Branch "${branch}" is checked out at ${holder}. Attach that worktree or move to a new one.`;
  }
  return null;
});
