import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { type CommandResult, commandFailure, runCommand } from "../gitForge/processRunner.ts";

export class ExternalSkillError extends Schema.TaggedError<ExternalSkillError>()(
  "ExternalSkillError",
  {
    reason: Schema.Literals(["invalid", "not-found", "conflict", "dirty", "git-failed"]),
    detail: Schema.String,
  },
) {
  override get message(): string {
    return this.detail;
  }
}

const NETWORK_TIMEOUT_MS = 120_000;
const LOCAL_TIMEOUT_MS = 20_000;
const MAX_FAILURE_CHARS = 300;

// A checkout is someone else's code: its hooks and helpers must never run. Background maintenance
// stays off because it outlives the command and would hold files open while a skill is removed.
const SAFE_CONFIG = [
  "-c",
  "core.hooksPath=/dev/null",
  "-c",
  "core.fsmonitor=false",
  "-c",
  "protocol.ext.allow=never",
  "-c",
  "maintenance.auto=false",
];

const failureDetail = (result: CommandResult, fallback: string): string => {
  const text = commandFailure(result, fallback);
  const fatal = text.split(/\r?\n/).find((line) => /^(?:fatal|error):/.test(line));
  return (fatal?.replace(/^(?:fatal|error):\s*/, "") ?? text).slice(0, MAX_FAILURE_CHARS);
};

const git = (
  cwd: string,
  args: ReadonlyArray<string>,
  options: { readonly fallback: string; readonly timeoutMs?: number },
): Effect.Effect<string, ExternalSkillError> =>
  Effect.gen(function* () {
    const result = yield* runCommand(["git", ...SAFE_CONFIG, ...args], {
      cwd,
      timeoutMs: options.timeoutMs ?? LOCAL_TIMEOUT_MS,
      // Without this, a checkout with a damaged .git would resolve to a repository above it.
      env: { GIT_CEILING_DIRECTORIES: NodePath.dirname(cwd) },
    });
    if (result.exitCode !== 0) {
      return yield* new ExternalSkillError({
        reason: "git-failed",
        detail: failureDetail(result, options.fallback),
      });
    }
    return result.stdout;
  });

const gitLine = (cwd: string, args: ReadonlyArray<string>, fallback: string) =>
  git(cwd, args, { fallback }).pipe(Effect.map((stdout) => stdout.trim()));

export const isCheckout = (path: string): boolean => NodeFS.existsSync(NodePath.join(path, ".git"));

export const cloneRepository = (input: {
  readonly repoUrl: string;
  readonly branch: string | null;
  readonly destination: string;
}): Effect.Effect<void, ExternalSkillError> =>
  git(
    NodePath.dirname(input.destination),
    [
      "clone",
      "--quiet",
      "--no-tags",
      "--single-branch",
      ...(input.branch === null ? [] : ["--branch", input.branch]),
      "--",
      input.repoUrl,
      input.destination,
    ],
    { fallback: "Could not clone the repository.", timeoutMs: NETWORK_TIMEOUT_MS },
  ).pipe(Effect.asVoid);

export const readHead = (path: string) =>
  gitLine(path, ["rev-parse", "--verify", "HEAD"], "Could not read the current commit.");

export const readBranch = (path: string) =>
  gitLine(path, ["symbolic-ref", "--short", "HEAD"], "The checkout is not on a branch.");

const readOrigin = (path: string) =>
  gitLine(path, ["config", "--get", "remote.origin.url"], "The checkout has no origin.");

/** Paths with edits, staged changes or untracked files. */
export const listChangedFiles = (path: string) =>
  git(path, ["status", "--porcelain", "-z", "--no-renames", "--untracked-files=all"], {
    fallback: "Could not read the checkout's status.",
  }).pipe(
    Effect.map((stdout) =>
      stdout
        .split("\0")
        .filter((entry) => entry.length > 0)
        .map((entry) => entry.slice(3)),
    ),
  );

/** Fails unless the checkout is still the one Scuttle made and holds no local edits. */
export const assertUpdatable = Effect.fn("externalSkillGit.assertUpdatable")(function* (input: {
  readonly path: string;
  readonly repoUrl: string;
  readonly branch: string;
}) {
  const branch = yield* readBranch(input.path);
  if (branch !== input.branch) {
    return yield* new ExternalSkillError({
      reason: "conflict",
      detail: `The checkout is on “${branch}” instead of “${input.branch}”.`,
    });
  }
  if ((yield* readOrigin(input.path)) !== input.repoUrl) {
    return yield* new ExternalSkillError({
      reason: "conflict",
      detail: "The checkout's origin no longer matches the repository URL.",
    });
  }
  if ((yield* listChangedFiles(input.path)).length > 0) {
    return yield* new ExternalSkillError({
      reason: "dirty",
      detail: "The checkout has local edits. Commit them elsewhere or discard them first.",
    });
  }
});

/** Fetches the branch and returns its newest commit without touching the working tree. */
export const fetchLatest = Effect.fn("externalSkillGit.fetchLatest")(function* (
  path: string,
  branch: string,
) {
  yield* git(path, ["fetch", "--quiet", "--no-tags", "origin", `refs/heads/${branch}`], {
    fallback: "Could not fetch the repository.",
    timeoutMs: NETWORK_TIMEOUT_MS,
  });
  return yield* gitLine(
    path,
    ["rev-parse", "--verify", "FETCH_HEAD"],
    "Could not read the fetched commit.",
  );
});

export const fastForward = (path: string) =>
  git(path, ["merge", "--quiet", "--ff-only", "FETCH_HEAD"], {
    fallback: "The branch can't be fast-forwarded.",
  }).pipe(Effect.asVoid);

/** Only for a tree already known to be clean. */
export const moveCleanCheckoutTo = (path: string, commit: string) =>
  git(path, ["reset", "--quiet", "--hard", commit], {
    fallback: `Could not go back to ${commit.slice(0, 7)}.`,
  }).pipe(Effect.asVoid);
