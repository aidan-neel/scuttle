import type { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { Thread } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { commandFailure } from "../gitForge/processRunner.ts";
import { endEarlierProcesses } from "../sessionProcesses.ts";
import { canonicalPath, fromGitPath, runGit } from "../worktree/gitWorktree.ts";
import { isLockOpen } from "../worktree/openFileCheck.ts";
import { isOwnedWorktree, threadsUsingWorktree } from "../worktree/worktreeSettings.ts";

const LOCATE_LOCK = [
  "rev-parse",
  "--path-format=absolute",
  "--show-toplevel",
  "--git-common-dir",
  "--git-path",
  "index.lock",
];

interface Checks {
  /** Unix milliseconds. Every process this server started is younger. */
  readonly serverStartedAt: number;
  readonly isLockOpen: (path: string) => Effect.Effect<boolean, Error>;
}

type WorkerThread = Pick<Thread, "id" | "runtime" | "cwd">;

const readLock = (path: string) => NodeFS.lstatSync(path, { bigint: true, throwIfNoEntry: false });

type LockStat = NonNullable<ReturnType<typeof readLock>>;

const isUnchanged = (before: LockStat, after: LockStat) =>
  before.dev === after.dev &&
  before.ino === after.ino &&
  before.size === after.size &&
  before.mtimeNs === after.mtimeNs &&
  before.ctimeNs === after.ctimeNs;

const locate = Effect.fn("workerIndexLock.locate")(function* (cwd: string) {
  const result = yield* runGit(cwd, LOCATE_LOCK);
  if (result.exitCode !== 0)
    return yield* Effect.fail(new Error(commandFailure(result, "git rev-parse failed")));
  const [topLevel = "", commonDir = "", path = ""] = result.stdout
    .split(/\r?\n/)
    .map((line) => fromGitPath(line));
  const worktreeDirs = NodePath.join(canonicalPath(commonDir), "worktrees");
  return {
    path,
    isLinkedWorktree:
      canonicalPath(topLevel) === canonicalPath(cwd) &&
      canonicalPath(NodePath.dirname(NodePath.dirname(path))) === worktreeDirs,
  };
});

const reasonToKeep = (
  lock: LockStat,
  { serverStartedAt }: Checks,
  isWorkersOwn: boolean,
): string | null => {
  if (!isWorkersOwn) return "it is not in a worktree Scuttle made";
  if (!lock.isFile() || lock.size !== 0n) return "it is not an empty file";
  if (Number(lock.mtimeNs) / 1e6 >= serverStartedAt) return "it is newer than this server";
  // Other users' open files are hidden from the check below.
  const user = process.getuid?.();
  if (user !== undefined && lock.uid !== BigInt(user)) return "another user made it";
  return null;
};

const recover = Effect.fn("workerIndexLock.recover")(function* (
  db: Database,
  thread: WorkerThread,
  checks: Checks,
) {
  const isManaged = thread.runtime === "worktree" && isOwnedWorktree(db, thread.cwd);
  // A local project may not use git at all.
  const located = yield* isManaged
    ? locate(thread.cwd)
    : locate(thread.cwd).pipe(Effect.catch(() => Effect.succeed(null)));
  const found = located && readLock(located.path);
  if (!located || !found) return;

  const { path, isLinkedWorktree } = located;
  const keep = (reason: string) =>
    Effect.logWarning(`Left ${path} in place for worker thread ${thread.id}: ${reason}.`);

  const reason = reasonToKeep(found, checks, isManaged && isLinkedWorktree);
  if (reason !== null) return yield* keep(reason);

  const users = [thread, ...threadsUsingWorktree(db, thread.cwd)].map(({ id }) => id);
  const ended = yield* Effect.tryPromise({
    try: () => endEarlierProcesses(db, users),
    catch: (cause) => new Error("Could not end the worker's earlier processes.", { cause }),
  });
  if (!ended) return yield* keep("a process from an earlier turn may still be running");
  if (yield* checks.isLockOpen(path)) return yield* keep("a process has it open or may have");

  const removed = yield* Effect.try({
    try: () => {
      const latest = readLock(path);
      if (!latest || !isUnchanged(found, latest)) return false;
      NodeFS.unlinkSync(path);
      return true;
    },
    catch: (cause) => new Error(`Could not remove ${path}.`, { cause }),
  });
  if (!removed) return yield* keep("it changed while Scuttle checked it");
  yield* Effect.logInfo(`Removed orphaned ${path} for worker thread ${thread.id}.`);
});

/**
 * Removes the `index.lock` a git process left in a worker's worktree when it was killed, which
 * would fail every later commit there. Git keeps a lock open for as long as it is empty, so an
 * empty lock that no process has open is orphaned. Anything less certain stays, and never fails.
 */
export const recoverIndexLock = (
  db: Database,
  thread: WorkerThread,
  checks: Partial<Checks> = {},
): Effect.Effect<void> =>
  recover(db, thread, { serverStartedAt: performance.timeOrigin, isLockOpen, ...checks }).pipe(
    Effect.catchCause((cause) =>
      Effect.logWarning(
        `Could not check worker thread ${thread.id} for a stale index.lock.`,
        cause,
      ),
    ),
  );
