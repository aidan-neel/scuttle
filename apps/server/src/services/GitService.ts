import * as NodePath from "node:path";
import type {
  GitBranchInfo,
  GitCheckoutInput,
  GitCommitInput,
  GitRemote,
  GitStatus,
} from "@scuttle/contracts";
import * as Cache from "effect/Cache";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { checkpointWorkSettled } from "./checkpointQueue.ts";
import {
  applyLineDeltas,
  describeRemote,
  isSafeRepoPath,
  type KnownForgeHosts,
  parseNumstatZ,
  parsePorcelainV2,
  summarizeFiles,
} from "./gitForge/gitParse.ts";
import { commandFailure, runCommand } from "./gitForge/processRunner.ts";
import { redactSecrets } from "./gitForge/redact.ts";

export class GitServiceError extends Schema.TaggedError<GitServiceError>()("GitServiceError", {
  operation: Schema.String,
  detail: Schema.String,
}) {
  override get message(): string {
    return `Git ${this.operation} failed: ${this.detail}`;
  }
}

interface RepoInspection {
  readonly isGitRepo: boolean;
  readonly rootPath: string;
  readonly defaultBranch: string;
  readonly currentBranch: string;
}

const runGit = (cwd: string, args: ReadonlyArray<string>, timeoutMs?: number) =>
  runCommand(["git", ...args], { cwd, ...(timeoutMs !== undefined ? { timeoutMs } : {}) });

const BRANCH_LIST_TTL_MS = 3_000;
const BRANCH_LIST_CAPACITY = 64;
const NETWORK_TIMEOUT_MS = 120_000;
const LONG_TIMEOUT_MS = 600_000;

export class GitService extends Context.Service<
  GitService,
  {
    readonly inspectRepo: (dirPath: string) => Effect.Effect<RepoInspection>;
    readonly currentBranch: (cwd: string) => Effect.Effect<string | null>;
    /** Answers repeat calls for one repo within a few seconds from one shared git run. */
    readonly listBranches: (repoPath: string) => Effect.Effect<ReadonlyArray<GitBranchInfo>>;
    /** Drops cached branch lists after a change made outside `checkout`, such as adding a worktree. */
    readonly invalidateBranches: Effect.Effect<void>;
    readonly status: (cwd: string, known: KnownForgeHosts) => Effect.Effect<GitStatus>;
    readonly commit: (cwd: string, input: GitCommitInput) => Effect.Effect<string, GitServiceError>;
    readonly push: (cwd: string) => Effect.Effect<string, GitServiceError>;
    readonly pull: (cwd: string) => Effect.Effect<string, GitServiceError>;
    readonly checkout: (
      cwd: string,
      input: GitCheckoutInput,
    ) => Effect.Effect<string, GitServiceError>;
  }
>()("scuttle/server/GitService") {}

const make = Effect.gen(function* () {
  const currentBranch = Effect.fn("GitService.currentBranch")(function* (cwd: string) {
    const result = yield* runGit(cwd, ["symbolic-ref", "--quiet", "HEAD"]);
    const ref = result.stdout.trim();
    const prefix = "refs/heads/";

    return result.exitCode === 0 && ref.startsWith(prefix) ? ref.slice(prefix.length) : null;
  });

  const inspectRepo = Effect.fn("GitService.inspectRepo")(function* (dirPath: string) {
    const resolved = NodePath.resolve(dirPath);
    const rootRes = yield* runGit(resolved, ["rev-parse", "--show-toplevel"]);
    if (rootRes.exitCode !== 0) {
      return { isGitRepo: false, rootPath: resolved, defaultBranch: "main", currentBranch: "main" };
    }
    const rootPath = rootRes.stdout.trim() || resolved;
    const [currentRef, originHead, branches] = yield* Effect.all(
      [
        currentBranch(rootPath),
        runGit(rootPath, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"]),
        runGit(rootPath, ["branch", "--format=%(refname:short)"]),
      ],
      { concurrency: "unbounded" },
    );
    const checkoutBranch = currentRef ?? "main";
    let defaultBranch = checkoutBranch;
    if (originHead.exitCode === 0) {
      const ref = originHead.stdout.trim();
      const slash = ref.indexOf("/");
      if (slash >= 0 && ref.slice(slash + 1).length > 0) {
        defaultBranch = ref.slice(slash + 1);
      }
    } else {
      const names = branches.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.length > 0);
      if (names.includes("main")) defaultBranch = "main";
      else if (names.includes("master")) defaultBranch = "master";
    }

    return {
      isGitRepo: true,
      rootPath,
      defaultBranch,
      currentBranch: checkoutBranch,
    };
  });

  const listBranchesFresh = Effect.fn("GitService.listBranchesFresh")(function* (repoPath: string) {
    const inspection = yield* inspectRepo(repoPath);
    if (!inspection.isGitRepo) {
      return [{ name: "main", isCurrent: true, isDefault: true, isWorktree: false }];
    }

    const branchList = yield* runGit(inspection.rootPath, [
      "branch",
      "--format=%(HEAD)\t%(refname:short)\t%(worktreepath)",
    ]);
    if (branchList.exitCode !== 0) {
      return [
        {
          name: inspection.currentBranch,
          isCurrent: true,
          isDefault: inspection.currentBranch === inspection.defaultBranch,
          isWorktree: false,
        },
      ];
    }

    const branches: GitBranchInfo[] = [];
    for (const line of branchList.stdout.split(/\r?\n/)) {
      if (line.trim().length === 0) continue;
      const [headMarker, name, wtPath] = line.split("\t");
      const trimmed = name?.trim() ?? "";
      if (trimmed.length === 0) continue;
      branches.push({
        name: trimmed,
        isCurrent: headMarker?.trim() === "*",
        isDefault: trimmed === inspection.defaultBranch,
        isWorktree: (wtPath?.trim().length ?? 0) > 0,
      });
    }

    if (branches.length === 0) {
      return [
        {
          name: inspection.currentBranch,
          isCurrent: true,
          isDefault: true,
          isWorktree: false,
        },
      ];
    }

    branches.sort((a, b) => {
      if (a.isDefault !== b.isDefault) return a.isDefault ? -1 : 1;
      if (a.isCurrent !== b.isCurrent) return a.isCurrent ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return branches;
  });

  const branchCache = yield* Cache.make({
    lookup: listBranchesFresh,
    capacity: BRANCH_LIST_CAPACITY,
    timeToLive: `${BRANCH_LIST_TTL_MS} millis`,
  });
  const listBranches = (repoPath: string) => Cache.get(branchCache, repoPath);
  const invalidateBranches = Cache.invalidateAll(branchCache);

  const requireRoot = Effect.fn("GitService.requireRoot")(function* (
    cwd: string,
    operation: string,
  ) {
    const topLevel = yield* runGit(NodePath.resolve(cwd), ["rev-parse", "--show-toplevel"]);
    if (topLevel.exitCode !== 0) {
      return yield* new GitServiceError({ operation, detail: `${cwd} is not a Git repository.` });
    }
    return topLevel.stdout.trim();
  });

  const fail = (operation: string, result: Parameters<typeof commandFailure>[0]) =>
    new GitServiceError({
      operation,
      detail: redactSecrets(commandFailure(result, `git ${operation} failed`)),
    });

  const listRemotes = Effect.fn("GitService.listRemotes")(function* (root: string) {
    const remoteUrls = yield* runGit(root, ["config", "--get-regexp", "^remote\\..*\\.url$"]);
    const remotes = new Map<string, string>();
    for (const line of remoteUrls.stdout.split(/\r?\n/)) {
      const match = /^remote\.(.+)\.url (.+)$/.exec(line.trim());
      if (match !== null) remotes.set(match[1]!, match[2]!);
    }
    return remotes;
  });

  const pickRemoteName = (remotes: ReadonlyMap<string, string>, upstream: string | null) => {
    const upstreamRemote = upstream?.split("/")[0];
    if (upstreamRemote !== undefined && remotes.has(upstreamRemote)) return upstreamRemote;
    if (remotes.has("origin")) return "origin";
    return remotes.keys().next().value ?? null;
  };

  const status = Effect.fn("GitService.status")(function* (cwd: string, known: KnownForgeHosts) {
    const rootRes = yield* runGit(NodePath.resolve(cwd), ["rev-parse", "--show-toplevel"]);
    if (rootRes.exitCode !== 0) return { kind: "not-a-repo" as const, path: cwd };
    const root = rootRes.stdout.trim();
    const [porcelain, unstaged, staged, remotes] = yield* Effect.all(
      [
        runGit(root, ["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=all"]),
        runGit(root, ["diff", "--numstat", "-z"]),
        runGit(root, ["diff", "--cached", "--numstat", "-z"]),
        listRemotes(root),
      ],
      { concurrency: "unbounded" },
    );
    const parsed = parsePorcelainV2(porcelain.stdout);
    const files = applyLineDeltas(parsed.files, [
      parseNumstatZ(unstaged.stdout),
      parseNumstatZ(staged.stdout),
    ]);
    const remoteName = pickRemoteName(remotes, parsed.upstream);
    const remote: GitRemote | null =
      remoteName === null ? null : describeRemote(remoteName, remotes.get(remoteName)!, known);
    return {
      kind: "repo" as const,
      branch: parsed.branch,
      upstream: parsed.upstream,
      ahead: parsed.ahead,
      behind: parsed.behind,
      hasCommits: parsed.hasCommits,
      remote,
      forge: remote?.forge ?? "none",
      files,
      summary: summarizeFiles(files),
    };
  });

  const commit = Effect.fn("GitService.commit")(function* (cwd: string, input: GitCommitInput) {
    const root = yield* requireRoot(cwd, "commit");
    const paths = input.paths ?? [];
    const unsafe = paths.find((path) => !isSafeRepoPath(path));
    if (unsafe !== undefined) {
      return yield* new GitServiceError({
        operation: "commit",
        detail: `Path "${unsafe}" must be relative to the repository root.`,
      });
    }
    const addRes = yield* runGit(
      root,
      paths.length > 0 ? ["add", "-A", "--", ...paths] : ["add", "-A"],
      LONG_TIMEOUT_MS,
    );
    if (addRes.exitCode !== 0) return yield* fail("add", addRes);
    const commitArgs = ["commit", "-m", input.message];
    const commitRes = yield* runGit(
      root,
      paths.length > 0 ? [...commitArgs, "--", ...paths] : commitArgs,
      LONG_TIMEOUT_MS,
    );
    if (commitRes.exitCode !== 0) return yield* fail("commit", commitRes);
    const sha = yield* runGit(root, ["rev-parse", "--short", "HEAD"]);
    return `Committed ${sha.stdout.trim()}`;
  });

  const push = Effect.fn("GitService.push")(function* (cwd: string) {
    const root = yield* requireRoot(cwd, "push");
    const parsed = parsePorcelainV2(
      (yield* runGit(root, ["status", "--porcelain=v2", "--branch", "-z"])).stdout,
    );
    if (parsed.branch === null) {
      return yield* new GitServiceError({
        operation: "push",
        detail: "HEAD is detached. Switch to a branch before pushing.",
      });
    }
    let args: ReadonlyArray<string> = ["push"];
    if (parsed.upstream === null) {
      const remoteName = pickRemoteName(yield* listRemotes(root), null);
      if (remoteName === null) {
        return yield* new GitServiceError({
          operation: "push",
          detail: "No remote is configured. Add one with `git remote add origin <url>`.",
        });
      }
      args = ["push", "--set-upstream", remoteName, "HEAD"];
    }
    const pushed = yield* runGit(root, args, NETWORK_TIMEOUT_MS);
    if (pushed.exitCode !== 0) return yield* fail("push", pushed);
    return parsed.upstream === null
      ? `Pushed ${parsed.branch} and set upstream`
      : `Pushed ${parsed.branch}`;
  });

  const pull = Effect.fn("GitService.pull")(function* (cwd: string) {
    const root = yield* requireRoot(cwd, "pull");
    const pulled = yield* runGit(root, ["pull", "--ff-only"], NETWORK_TIMEOUT_MS);
    if (pulled.exitCode !== 0) return yield* fail("pull", pulled);
    return /up to date/i.test(pulled.stdout) ? "Already up to date" : "Pulled latest changes";
  });

  const checkout = Effect.fn("GitService.checkout")(function* (
    cwd: string,
    input: GitCheckoutInput,
  ) {
    const root = yield* requireRoot(cwd, "checkout");
    yield* checkpointWorkSettled({ cwd: root });
    const valid = yield* runGit(root, ["check-ref-format", "--branch", input.branch]);
    if (valid.exitCode !== 0 || input.branch.startsWith("-")) {
      return yield* new GitServiceError({
        operation: "checkout",
        detail: `"${input.branch}" is not a valid branch name.`,
      });
    }
    const create = input.create === true;
    const switched = yield* runGit(
      root,
      create ? ["switch", "-c", input.branch] : ["switch", input.branch],
    );
    yield* invalidateBranches;
    if (switched.exitCode !== 0) return yield* fail("checkout", switched);
    return create ? `Created and switched to ${input.branch}` : `Switched to ${input.branch}`;
  });

  return GitService.of({
    inspectRepo,
    currentBranch,
    listBranches,
    invalidateBranches,
    status,
    commit,
    push,
    pull,
    checkout,
  });
});

export const layer = Layer.effect(GitService, make);
