import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { WorktreeInfo, WorktreeSetupResult } from "@scuttle/contracts";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Semaphore from "effect/Semaphore";
import type * as Types from "effect/Types";
import { commandFailure, runCommand } from "../gitForge/processRunner.ts";
import { findPosixShell, MISSING_SHELL_MESSAGE } from "./posixShell.ts";

const LONG_TIMEOUT_MS = 600_000;
const SETUP_TIMEOUT_MS = 120_000;
const SETUP_OUTPUT_LIMIT = 16_000;

export const runGit = (cwd: string, args: ReadonlyArray<string>, timeoutMs?: number) =>
  runCommand(["git", ...args], { cwd, ...(timeoutMs !== undefined ? { timeoutMs } : {}) });

export const canonicalPath = (path: string): string => {
  try {
    return NodeFS.realpathSync(path);
  } catch {
    return NodePath.resolve(path);
  }
};

export const canonicalPathAsync = (path: string): Effect.Effect<string> =>
  Effect.promise(() => NodeFS.promises.realpath(path).catch(() => NodePath.resolve(path)));

export const isInsideDir = (child: string, parent: string): boolean => {
  const rel = NodePath.relative(canonicalPath(parent), canonicalPath(child));
  return rel.length > 0 && !rel.startsWith("..") && !NodePath.isAbsolute(rel);
};

/** Git prints `C:/repo` on Windows, while the rest of Scuttle stores and shows `C:\\repo`. */
export const fromGitPath = (path: string): string =>
  process.platform === "win32" ? path.replaceAll("/", NodePath.sep) : path;

type ParsedWorktree = Omit<WorktreeInfo, "isMain" | "isDirty">;

const parseWorktreePorcelain = (stdout: string): ReadonlyArray<ParsedWorktree> => {
  const entries: ParsedWorktree[] = [];
  let current: Types.Mutable<ParsedWorktree> | null = null;
  const flush = () => {
    if (current !== null) entries.push(current);
    current = null;
  };
  for (const line of stdout.split(/\r?\n/)) {
    if (line.length === 0) {
      flush();
      continue;
    }
    const space = line.indexOf(" ");
    const key = space < 0 ? line : line.slice(0, space);
    const value = space < 0 ? "" : line.slice(space + 1);
    if (key === "worktree") {
      flush();
      current = { path: fromGitPath(value), head: null, branch: null, isBare: false };
    } else if (current !== null) {
      if (key === "HEAD") current.head = value;
      else if (key === "branch") current.branch = value.replace(/^refs\/heads\//, "");
      else if (key === "bare") current.isBare = true;
    }
  }
  flush();
  return entries;
};

export interface ChangedFile {
  readonly path: string;
  readonly untracked: boolean;
}

export const listLocalChanges = (cwd: string): Effect.Effect<ReadonlyArray<ChangedFile>> =>
  runGit(cwd, ["status", "--porcelain", "--untracked-files=all"]).pipe(
    Effect.map((res) =>
      res.exitCode === 0
        ? res.stdout
            .split("\n")
            .filter((line) => line.length > 3)
            .map((line) => ({ path: line.slice(3), untracked: line.startsWith("??") }))
        : [],
    ),
  );

export const listChangedFiles = (cwd: string): Effect.Effect<ReadonlyArray<string>> =>
  Effect.map(listLocalChanges(cwd), (changes) => changes.map((change) => change.path));

// "normal" reports an untracked folder as one line instead of walking every file inside it.
export const isDirty = (cwd: string): Effect.Effect<boolean> =>
  runGit(cwd, ["status", "--porcelain", "--untracked-files=normal"]).pipe(
    Effect.map((res) => res.exitCode === 0 && res.stdout.trim().length > 0),
  );

export const describeHead = Effect.fn("gitWorktree.describeHead")(function* (
  cwd: string,
  baseBranch: string,
) {
  const refs = [`origin/${baseBranch}`, baseBranch];
  const [head, ...found] = yield* Effect.all(
    [
      runGit(cwd, ["rev-parse", "--short", "HEAD"]),
      ...refs.map((ref) => runGit(cwd, ["rev-parse", "--verify", "--quiet", "--short", ref])),
    ],
    { concurrency: "unbounded" },
  );
  if (head.exitCode !== 0) return undefined;
  const commit = `commit ${head.stdout.trim()}`;
  // Many refs can share the commit, so only the requested base is worth naming.
  const index = found.findIndex((result) => result.stdout.trim() === head.stdout.trim());

  return index < 0 ? commit : `${refs[index]}, ${commit}`;
});

export const listWorktrees = Effect.fn("gitWorktree.listWorktrees")(function* (repoRoot: string) {
  const res = yield* runGit(repoRoot, ["worktree", "list", "--porcelain"]);
  if (res.exitCode !== 0)
    return yield* Effect.fail(commandFailure(res, "git worktree list failed"));
  return parseWorktreePorcelain(res.stdout).map((entry, index): WorktreeInfo => ({
    ...entry,
    isMain: index === 0,
  }));
});

// Up to this many worktrees, a first listing is fast enough to wait for.
const LIVE_STATUS_LIMIT = 8;
const STATUS_TTL_MS = 20_000;
const FEW_STATUS_TTL_MS = 3_000;
const STATUS_CONCURRENCY = 4;

const hasCheckout = (entry: WorktreeInfo) => !entry.isBare && NodeFS.existsSync(entry.path);

export const makeDirtyStatusCache = Effect.gen(function* () {
  const known = new Map<string, { readonly dirty: boolean; readonly checkedAt: number }>();
  const refreshes = yield* FiberMap.make<string>();

  const probe = Effect.fn("gitWorktree.probeDirtyStatus")(function* (path: string) {
    const dirty = yield* isDirty(path);
    known.set(path, { dirty, checkedAt: yield* Clock.currentTimeMillis });
    return dirty;
  });

  const probeAll = (paths: ReadonlyArray<string>) =>
    Effect.forEach(paths, probe, { concurrency: STATUS_CONCURRENCY, discard: true });

  /**
   * Adds `isDirty` where known and refreshes old answers behind the reply. Only a small
   * repo's first listing waits for git.
   */
  const annotate = Effect.fn("gitWorktree.annotateDirtyStatus")(function* (
    repoRoot: string,
    entries: ReadonlyArray<WorktreeInfo>,
  ) {
    const paths = entries.filter(hasCheckout).map((entry) => entry.path);
    const few = entries.length <= LIVE_STATUS_LIMIT;
    const probedNow = new Set(few ? paths.filter((path) => !known.has(path)) : []);
    if (probedNow.size > 0) yield* probeAll([...probedNow]);

    const now = yield* Clock.currentTimeMillis;
    const ttl = few ? FEW_STATUS_TTL_MS : STATUS_TTL_MS;
    const stale = paths.filter(
      (path) => !probedNow.has(path) && now - (known.get(path)?.checkedAt ?? -Infinity) >= ttl,
    );
    if (stale.length > 0) {
      yield* FiberMap.run(refreshes, repoRoot, probeAll(stale), {
        onlyIfMissing: true,
        startImmediately: false,
      });
    }

    const checkedOut = new Set(paths);
    return entries.map((entry): WorktreeInfo => {
      const status = checkedOut.has(entry.path) ? known.get(entry.path) : undefined;
      return status === undefined ? entry : { ...entry, isDirty: status.dirty };
    });
  });

  /** A live check that never reads the cache, for guards that protect uncommitted work. */
  const checkNow = (entry: WorktreeInfo) =>
    hasCheckout(entry) ? probe(entry.path) : Effect.succeed(false);

  return { annotate, checkNow, forget: (path: string) => void known.delete(path) };
});

export const isValidBranchName = (cwd: string, name: string): Effect.Effect<boolean> =>
  name.startsWith("-")
    ? Effect.succeed(false)
    : runGit(cwd, ["check-ref-format", "--branch", name]).pipe(
        Effect.map((res) => res.exitCode === 0),
      );

export const refExists = (cwd: string, ref: string) =>
  runGit(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).pipe(
    Effect.map((res) => res.exitCode === 0),
  );

// Git reads every worktree's metadata while adding one and fails on another that is half written.
const addLock = Semaphore.makeUnsafe(1);

export type WorktreeCheckout =
  | { readonly kind: "new-branch"; readonly branch: string; readonly startPoint: string }
  | { readonly kind: "existing-branch"; readonly branch: string };

export const addWorktree = Effect.fn("gitWorktree.addWorktree")(function* (input: {
  readonly repoRoot: string;
  readonly path: string;
  readonly checkout: WorktreeCheckout;
  readonly onCancel: Effect.Effect<void>;
}) {
  const { checkout } = input;
  NodeFS.mkdirSync(NodePath.dirname(input.path), { recursive: true });
  const args =
    checkout.kind === "new-branch"
      ? ["--no-track", "-b", checkout.branch, "--", input.path, checkout.startPoint]
      : ["--", input.path, checkout.branch];
  const res = yield* addLock.withPermit(
    runGit(input.repoRoot, ["worktree", "add", ...args], LONG_TIMEOUT_MS).pipe(
      Effect.onInterrupt(() => input.onCancel),
    ),
  );
  if (res.exitCode !== 0) return yield* Effect.fail(commandFailure(res, "git worktree add failed"));
});

export const removeWorktree = Effect.fn("gitWorktree.removeWorktree")(function* (
  repoRoot: string,
  path: string,
  force: boolean,
) {
  const res = yield* runGit(
    repoRoot,
    ["worktree", "remove", ...(force ? ["--force"] : []), path],
    LONG_TIMEOUT_MS,
  );
  yield* runGit(repoRoot, ["worktree", "prune"]);
  if (res.exitCode !== 0 && NodeFS.existsSync(path))
    return yield* Effect.fail(commandFailure(res, "git worktree remove failed"));
});

export const discardWorktree = (repoRoot: string, path: string, branch: string) =>
  removeWorktree(repoRoot, path, true).pipe(
    Effect.ignore,
    Effect.andThen(runGit(repoRoot, ["branch", "-D", branch])),
    Effect.asVoid,
  );

export const readHeadSha = (cwd: string) =>
  runGit(cwd, ["rev-parse", "HEAD"]).pipe(Effect.map((res) => res.stdout.trim()));

export const dropUntouchedBranch = Effect.fn("gitWorktree.dropUntouchedBranch")(function* (
  repoRoot: string,
  created: { readonly branch: string; readonly startSha: string },
) {
  const ref = `refs/heads/${created.branch}`;
  const tip = yield* runGit(repoRoot, ["rev-parse", "--quiet", "--verify", ref]);
  if (tip.stdout.trim() !== created.startSha) return;
  const holders = yield* runGit(repoRoot, [
    "for-each-ref",
    "--format=%(refname)",
    `--contains=${created.startSha}`,
    "refs/heads",
    "refs/remotes",
    "refs/tags",
  ]);
  if (!holders.stdout.split("\n").some((name) => name !== "" && name !== ref)) return;
  // `-d` would test against the main checkout's HEAD, which often lags an origin start point.
  // The checks above prove nothing is lost, and `-D` still refuses a checked-out branch.
  yield* runGit(repoRoot, ["branch", "-D", "--", created.branch]);
});

const readStashSha = (cwd: string) =>
  runGit(cwd, ["rev-parse", "--quiet", "--verify", "refs/stash"]).pipe(
    Effect.map((res) => (res.exitCode === 0 ? res.stdout.trim() : null)),
  );

const dropStashBySha = Effect.fn("gitWorktree.dropStashBySha")(function* (
  cwd: string,
  sha: string,
) {
  const list = yield* runGit(cwd, ["stash", "list", "--format=%H"]);
  const index = list.stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .indexOf(sha);
  if (index >= 0) yield* runGit(cwd, ["stash", "drop", `stash@{${index}}`]);
});

export const carryChangesInto = Effect.fn("gitWorktree.carryChangesInto")(function* (input: {
  readonly sourceRoot: string;
  readonly worktreePath: string;
  readonly branch: string;
  readonly label: string;
}) {
  const { sourceRoot, worktreePath, branch } = input;
  if (!(yield* isDirty(sourceRoot))) return false;
  const before = yield* readStashSha(sourceRoot);
  const push = yield* runGit(sourceRoot, [
    "stash",
    "push",
    "--include-untracked",
    "--message",
    input.label,
  ]);
  const after = yield* readStashSha(sourceRoot);
  if (after === null || after === before) {
    yield* discardWorktree(sourceRoot, worktreePath, branch);
    return yield* Effect.fail(
      `Could not stash local changes for handoff: ${commandFailure(push, "git stash push failed")}`,
    );
  }
  const applied = yield* runGit(worktreePath, ["stash", "apply", after]);
  if (applied.exitCode === 0) {
    yield* dropStashBySha(sourceRoot, after);
    return true;
  }
  yield* discardWorktree(sourceRoot, worktreePath, branch);
  const restored = yield* runGit(sourceRoot, ["stash", "apply", after]);
  if (restored.exitCode === 0) yield* dropStashBySha(sourceRoot, after);
  return yield* Effect.fail(
    restored.exitCode === 0
      ? `Could not move local changes into the worktree; they were restored in ${sourceRoot}. ${commandFailure(applied, "")}`.trim()
      : `Could not move local changes into the worktree. They are kept in stash ${after}; run \`git stash apply ${after}\` in ${sourceRoot}.`,
  );
});

const SETUP_HEAD_LINES = 40;
const SETUP_TAIL_LINES = 80;

export const trimSetupOutput = (text: string): string => {
  const lines = text.split("\n");
  const kept =
    lines.length > SETUP_HEAD_LINES + SETUP_TAIL_LINES
      ? [
          ...lines.slice(0, SETUP_HEAD_LINES),
          `… ${lines.length - SETUP_HEAD_LINES - SETUP_TAIL_LINES} lines omitted …`,
          ...lines.slice(-SETUP_TAIL_LINES),
        ]
      : lines;
  const joined = kept.join("\n");
  return joined.length > SETUP_OUTPUT_LIMIT ? `${joined.slice(0, SETUP_OUTPUT_LIMIT)}…` : joined;
};

export const runSetupScript = Effect.fn("gitWorktree.runSetupScript")(function* (input: {
  readonly projectRoot: string;
  readonly worktreePath: string;
  readonly script: string;
  readonly env?: Readonly<Record<string, string>>;
}) {
  const { script } = input;
  const shell = yield* findPosixShell();
  if (shell === null) {
    return {
      script,
      exitCode: null,
      timedOut: false,
      durationMs: 0,
      output: MISSING_SHELL_MESSAGE,
    };
  }

  const startedAt = Date.now();
  const res = yield* runCommand([shell, "-lc", `exec 2>&1\n${script}`], {
    cwd: input.worktreePath,
    timeoutMs: SETUP_TIMEOUT_MS,
    env: {
      ...input.env,
      SCUTTLE_PROJECT_ROOT: input.projectRoot,
      SCUTTLE_WORKTREE_PATH: input.worktreePath,
      FORCE_COLOR: "0",
    },
  });
  return {
    script,
    exitCode: res.timedOut ? null : res.exitCode,
    timedOut: res.timedOut,
    durationMs: Date.now() - startedAt,
    output: trimSetupOutput(
      [res.stdout.trimEnd(), res.stderr.trimEnd()].filter((s) => s.length > 0).join("\n"),
    ),
  };
});

export const describeSetupFailure = (setup: WorktreeSetupResult): string | null => {
  if (setup.timedOut) {
    return `The worktree setup script timed out after ${Math.round(setup.durationMs / 1000)}s; its work may be incomplete. See setup.output.`;
  }
  if (setup.exitCode === 0) return null;
  const how = setup.exitCode === null ? "could not start" : `exited with code ${setup.exitCode}`;
  return `The worktree setup script ${how}; dependencies or build output may be missing. See setup.output.`;
};

export const readGitDir = Effect.fn("gitWorktree.readGitDir")(function* (path: string) {
  const result = yield* runGit(path, ["rev-parse", "--absolute-git-dir"]);
  return result.exitCode === 0 ? result.stdout.trim() : null;
});

export const isLockedGitDir = (gitDir: string): boolean =>
  NodeFS.existsSync(NodePath.join(gitDir, "locked"));
