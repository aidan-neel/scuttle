import type { GitChangedFile, GitStatusSummary } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import {
  applyLineDeltas,
  parseNumstatZ,
  parsePorcelainV2,
  summarizeFiles,
} from "../gitForge/gitParse.ts";
import { runGit } from "./gitRunner.ts";

export interface RepoStatusSnapshot {
  readonly branch: string | null;
  readonly upstream: string | null;
  readonly ahead: number;
  readonly behind: number;
  readonly hasCommits: boolean;
  readonly files: ReadonlyArray<GitChangedFile>;
  readonly summary: GitStatusSummary;
}

export const inspectRepoStatus = Effect.fn("GitService.inspectRepoStatus")(function* (
  root: string,
) {
  const porcelain = yield* runGit(root, [
    "status",
    "--porcelain=v2",
    "--branch",
    "-z",
    "--untracked-files=all",
  ]);
  const parsed = parsePorcelainV2(porcelain.stdout);
  const hasUnstaged = parsed.files.some((file) => file.unstaged && file.status !== "untracked");
  const hasStaged = parsed.files.some((file) => file.staged);
  const [unstaged, staged] = yield* Effect.all(
    [
      hasUnstaged ? runGit(root, ["diff", "--numstat", "-z"]) : Effect.succeed(null),
      hasStaged ? runGit(root, ["diff", "--cached", "--numstat", "-z"]) : Effect.succeed(null),
    ],
    { concurrency: "unbounded" },
  );
  const files = applyLineDeltas(parsed.files, [
    parseNumstatZ(unstaged === null ? "" : unstaged.stdout),
    parseNumstatZ(staged === null ? "" : staged.stdout),
  ]);
  return {
    branch: parsed.branch,
    upstream: parsed.upstream,
    ahead: parsed.ahead,
    behind: parsed.behind,
    hasCommits: parsed.hasCommits,
    files,
    summary: summarizeFiles(files),
  };
});

export const parseRemotesOutput = (stdout: string): Map<string, string> => {
  const remotes = new Map<string, string>();
  for (const line of stdout.split(/\r?\n/)) {
    const match = /^remote\.(.+)\.url (.+)$/.exec(line.trim());
    if (match !== null) remotes.set(match[1]!, match[2]!);
  }
  return remotes;
};

export const listRemotes = Effect.fn("GitService.listRemotes")(function* (root: string) {
  const remoteUrls = yield* runGit(root, ["config", "--get-regexp", "^remote\\..*\\.url$"]);
  return parseRemotesOutput(remoteUrls.stdout);
});
