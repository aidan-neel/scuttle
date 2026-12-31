import type { OverlapFile, OverlapSide, WorktreeOverlap } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { runGit } from "./gitWorktree.ts";

export interface ActiveWorktree extends OverlapSide {
  readonly head: string;
}

interface WorktreeChanges {
  readonly worktree: ActiveWorktree;
  readonly uncommitted: ReadonlySet<string>;
}

type MergeCheck =
  | { readonly kind: "merged"; readonly conflicts: ReadonlySet<string> }
  | { readonly kind: "unknown" };

const PAIR_CONCURRENCY = 4;

const splitNul = (text: string): ReadonlyArray<string> =>
  text.split("\0").filter((path) => path !== "");

const committedChanges = (root: string, base: string, head: string) =>
  runGit(root, ["diff", "--name-only", "--no-renames", "-z", base, head]).pipe(
    Effect.map((result) => new Set(result.exitCode === 0 ? splitNul(result.stdout) : [])),
  );

/** Merges two commits in memory. It writes loose objects, but touches no branch and no checkout. */
export const tryMerge = Effect.fn("mergeOverlap.tryMerge")(function* (
  root: string,
  left: string,
  right: string,
) {
  const result = yield* runGit(root, [
    "merge-tree",
    "--write-tree",
    "--name-only",
    "--no-messages",
    "-z",
    left,
    right,
  ]);
  // Exit 1 means conflicts. Git before 2.38 has no --write-tree and exits with another code.
  if (result.exitCode !== 0 && result.exitCode !== 1) return { kind: "unknown" } as const;
  const [tree = "", ...conflicts] = splitNul(result.stdout);
  if (!/^[0-9a-f]{40,64}$/.test(tree.trim())) return { kind: "unknown" } as const;
  return { kind: "merged", conflicts: new Set(conflicts) } as const;
});

const readChanges = Effect.fn("mergeOverlap.readChanges")(function* (worktree: ActiveWorktree) {
  const status = yield* runGit(worktree.path, [
    "status",
    "--porcelain",
    "--no-renames",
    "--untracked-files=all",
    "-z",
  ]);
  const changed = status.exitCode === 0 ? splitNul(status.stdout) : [];
  return { worktree, uncommitted: new Set(changed.map((line) => line.slice(3))) };
});

const fileStatus = (path: string, isUncommitted: boolean, merge: MergeCheck) => {
  if (merge.kind === "merged" && merge.conflicts.has(path)) return "conflict" as const;
  if (isUncommitted) return "uncommitted" as const;
  return merge.kind === "merged" ? ("merges" as const) : ("unknown" as const);
};

const isUntouched = ({ worktree, uncommitted }: WorktreeChanges, base: string) =>
  worktree.head === base && uncommitted.size === 0;

const comparePair = Effect.fn("mergeOverlap.comparePair")(function* (
  root: string,
  left: WorktreeChanges,
  right: WorktreeChanges,
) {
  const [a, b] = [left.worktree, right.worktree];
  const found = yield* runGit(root, ["merge-base", a.head, b.head]);
  if (found.exitCode !== 0) return null;
  const base = found.stdout.trim();
  if (isUntouched(left, base) || isUntouched(right, base)) return null;
  const [inA, inB] = yield* Effect.all(
    [committedChanges(root, base, a.head), committedChanges(root, base, b.head)],
    { concurrency: 2 },
  );
  const touchedA = new Set([...inA, ...left.uncommitted]);
  const touchedB = new Set([...inB, ...right.uncommitted]);
  const shared = [...touchedA].filter((path) => touchedB.has(path));

  const bothCommitted = inA.size > 0 && inB.size > 0;
  const merge: MergeCheck = bothCommitted
    ? yield* tryMerge(root, a.head, b.head)
    : { kind: "unknown" };
  // A rename can conflict on a path that only one side changed.
  const conflicts = merge.kind === "merged" ? [...merge.conflicts] : [];
  const paths = [...new Set([...shared, ...conflicts])].sort();
  if (paths.length === 0) return null;

  const files = paths.map((path): OverlapFile => {
    const isUncommitted = left.uncommitted.has(path) || right.uncommitted.has(path);
    return { path, status: fileStatus(path, isUncommitted, merge) };
  });
  const side = ({ path, branch, threads }: ActiveWorktree): OverlapSide => ({
    path,
    branch,
    threads,
  });
  return {
    left: side(a),
    right: side(b),
    risk: conflicts.length > 0 ? "conflict" : "overlap",
    checkedBy: merge.kind === "merged" ? "merge-tree" : "files",
    files,
  } satisfies WorktreeOverlap;
});

/** Finds the files that two worktrees both change, and whether Git can merge them. */
export const findOverlaps = Effect.fn("mergeOverlap.findOverlaps")(function* (
  root: string,
  worktrees: ReadonlyArray<ActiveWorktree>,
) {
  const changes = yield* Effect.forEach(worktrees, readChanges, { concurrency: PAIR_CONCURRENCY });
  const pairs = changes.flatMap((left, index) =>
    changes.slice(index + 1).map((right) => [left, right] as const),
  );
  const found = yield* Effect.forEach(pairs, ([left, right]) => comparePair(root, left, right), {
    concurrency: PAIR_CONCURRENCY,
  });
  return found
    .filter((overlap) => overlap !== null)
    .sort((a, b) => Number(b.risk === "conflict") - Number(a.risk === "conflict"));
});
