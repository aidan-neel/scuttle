import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { WorktreeInfo, WorktreeSetupResult } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import { commandFailure, runCommand } from "../gitForge/processRunner.ts";

const FETCH_TIMEOUT_MS = 20_000;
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

export const isInsideDir = (child: string, parent: string): boolean => {
  const rel = NodePath.relative(canonicalPath(parent), canonicalPath(child));
  return rel.length > 0 && !rel.startsWith("..") && !NodePath.isAbsolute(rel);
};

export const sanitizeSlug = (raw: string): string => {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  const boundary = cleaned.slice(0, 33).lastIndexOf("-");
  const slug = cleaned.length <= 32 ? cleaned : cleaned.slice(0, boundary > 0 ? boundary : 32);
  return slug.length > 0 ? slug : "thread";
};

type ParsedWorktree = Omit<WorktreeInfo, "isMain" | "isDirty">;

export const parseWorktreePorcelain = (stdout: string): ReadonlyArray<ParsedWorktree> => {
  const entries: ParsedWorktree[] = [];
  let current: { path: string; head: string | null; branch: string | null; bare: boolean } | null =
    null;
  const flush = () => {
    if (current !== null) {
      entries.push({
        path: current.path,
        head: current.head,
        branch: current.branch,
        isBare: current.bare,
      });
    }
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
      current = { path: value, head: null, branch: null, bare: false };
    } else if (current !== null) {
      if (key === "HEAD") current.head = value;
      else if (key === "branch") current.branch = value.replace(/^refs\/heads\//, "");
      else if (key === "bare") current.bare = true;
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

export const isDirty = (cwd: string): Effect.Effect<boolean> =>
  Effect.map(listChangedFiles(cwd), (files) => files.length > 0);

export const describeHead = Effect.fn("gitWorktree.describeHead")(function* (
  cwd: string,
  baseBranch: string,
) {
  const head = yield* runGit(cwd, ["rev-parse", "--short", "HEAD"]);
  if (head.exitCode !== 0) return undefined;
  const commit = `commit ${head.stdout.trim()}`;
  // Many refs can share the commit, so only the requested base is worth naming.
  for (const ref of [`origin/${baseBranch}`, baseBranch]) {
    const found = yield* runGit(cwd, ["rev-parse", "--verify", "--quiet", "--short", ref]);
    if (found.stdout.trim() === head.stdout.trim()) return `${ref}, ${commit}`;
  }
  return commit;
});

export const listWorktrees = Effect.fn("gitWorktree.listWorktrees")(function* (repoRoot: string) {
  const res = yield* runGit(repoRoot, ["worktree", "list", "--porcelain"]);
  if (res.exitCode !== 0)
    return yield* Effect.fail(commandFailure(res, "git worktree list failed"));
  const parsed = parseWorktreePorcelain(res.stdout);
  return yield* Effect.all(
    parsed.map((entry, index) =>
      entry.isBare || !NodeFS.existsSync(entry.path)
        ? Effect.succeed<WorktreeInfo>({ ...entry, isMain: index === 0 })
        : isDirty(entry.path).pipe(
            Effect.map((dirty): WorktreeInfo => ({
              ...entry,
              isMain: index === 0,
              isDirty: dirty,
            })),
          ),
    ),
    { concurrency: 4 },
  );
});

export const isValidBranchName = (cwd: string, name: string): Effect.Effect<boolean> =>
  name.startsWith("-")
    ? Effect.succeed(false)
    : runGit(cwd, ["check-ref-format", "--branch", name]).pipe(
        Effect.map((res) => res.exitCode === 0),
      );

const refExists = (cwd: string, ref: string) =>
  runGit(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).pipe(
    Effect.map((res) => res.exitCode === 0),
  );

export const resolveStartPoint = Effect.fn("gitWorktree.resolveStartPoint")(function* (input: {
  readonly repoRoot: string;
  readonly baseBranch: string;
  readonly startFromOrigin: boolean;
}) {
  const { repoRoot, baseBranch } = input;
  const safeBase = !baseBranch.startsWith("-") && baseBranch.trim().length > 0;
  if (input.startFromOrigin && safeBase) {
    const origin = yield* runGit(repoRoot, ["remote", "get-url", "origin"]);
    if (origin.exitCode === 0) {
      yield* runGit(repoRoot, ["fetch", "--quiet", "origin", baseBranch], FETCH_TIMEOUT_MS);
      if (yield* refExists(repoRoot, `refs/remotes/origin/${baseBranch}`)) {
        return { ref: `origin/${baseBranch}`, fromOrigin: true };
      }
    }
  }
  if (safeBase && (yield* refExists(repoRoot, baseBranch))) {
    return { ref: baseBranch, fromOrigin: false };
  }
  return { ref: "HEAD", fromOrigin: false };
});

// Git reads every worktree's metadata while adding one and fails on another that is half written.
const addLock = Semaphore.makeUnsafe(1);

export const addWorktree = Effect.fn("gitWorktree.addWorktree")(function* (input: {
  readonly repoRoot: string;
  readonly path: string;
  readonly branch: string;
  readonly startPoint: string;
}) {
  NodeFS.mkdirSync(NodePath.dirname(input.path), { recursive: true });
  const res = yield* addLock.withPermit(
    runGit(
      input.repoRoot,
      ["worktree", "add", "--no-track", "-b", input.branch, input.path, input.startPoint],
      LONG_TIMEOUT_MS,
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
  if (res.exitCode !== 0)
    return yield* Effect.fail(commandFailure(res, "git worktree remove failed"));
});

const discardWorktree = (repoRoot: string, path: string, branch: string) =>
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

export const runSetupScript = Effect.fn("gitWorktree.runSetupScript")(function* (
  cwd: string,
  script: string,
) {
  const startedAt = Date.now();
  const res = yield* runCommand(["sh", "-lc", `exec 2>&1\n${script}`], {
    cwd,
    timeoutMs: SETUP_TIMEOUT_MS,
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
