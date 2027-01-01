import type { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { StaleWorktree, WorktreeInfo } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { canonicalPath, isDirty, isLockedGitDir, readGitDir } from "./gitWorktree.ts";
import { readSlot } from "./slotStore.ts";
import { isOwnedWorktree } from "./worktreeSettings.ts";

const DAY_MS = 86_400_000;
export const DEFAULT_IDLE_DAYS = 7;

const modifiedAt = (path: string): number =>
  NodeFS.statSync(path, { throwIfNoEntry: false })?.mtimeMs ?? 0;

const checkStale = Effect.fn("staleWorktrees.checkStale")(function* (
  db: Database,
  worktree: WorktreeInfo,
  idleBefore: number,
) {
  const { path, branch } = worktree;
  // A detached checkout's commits would have no branch left to find them by.
  if (branch === null || !NodeFS.existsSync(path)) return null;
  const gitDir = yield* readGitDir(path);
  if (gitDir === null || isLockedGitDir(gitDir)) return null;
  const lastUsed = Math.max(
    modifiedAt(path),
    ...["HEAD", "index", "logs/HEAD"].map((file) => modifiedAt(NodePath.join(gitDir, file))),
  );
  if (lastUsed > idleBefore || (yield* isDirty(path))) return null;
  return {
    path,
    branch,
    slot: readSlot(db, path)?.slot ?? null,
    lastUsedAt: new Date(lastUsed).toISOString(),
  } satisfies StaleWorktree;
});

/** Worktrees Scuttle made that no thread uses, with nothing uncommitted, left alone for a while. */
export const findStaleWorktrees = Effect.fn("staleWorktrees.findStaleWorktrees")(function* (
  db: Database,
  worktrees: ReadonlyArray<WorktreeInfo>,
  threadsByPath: ReadonlyMap<string, ReadonlyArray<unknown>>,
  idleDays: number,
) {
  const candidates = worktrees.filter(
    ({ path, isMain, isBare }) =>
      !isMain && !isBare && isOwnedWorktree(db, path) && !threadsByPath.has(canonicalPath(path)),
  );
  const idleBefore = Date.now() - idleDays * DAY_MS;
  const stale = yield* Effect.forEach(
    candidates,
    (worktree) => checkStale(db, worktree, idleBefore),
    { concurrency: 4 },
  );
  return stale.filter((worktree) => worktree !== null);
});
