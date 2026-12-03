import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { ChangedFile } from "../services/worktree/gitWorktree.ts";
import type { DelegationWarning } from "./delegationMcpTypes.ts";

const PATH_TOKEN = /(?<![\w@$./:-])(?:[\w@$.-]+\/)+[\w@$.-]*\.[A-Za-z0-9]{1,8}(?![\w/])/g;
const MAX_PATHS = 40;
const MAX_LISTED = 5;

export const briefPaths = (brief: string): ReadonlyArray<string> =>
  [...new Set(brief.match(PATH_TOKEN) ?? [])]
    .filter((path) => !path.split("/").includes(".."))
    .slice(0, MAX_PATHS);

export const pathsMissingFromWorktree = (input: {
  readonly brief: string;
  readonly sources: ReadonlyArray<string>;
  readonly worktreePath: string;
  readonly exists?: (path: string) => boolean;
}): ReadonlyArray<string> => {
  const exists = input.exists ?? NodeFS.existsSync;
  return briefPaths(input.brief).filter(
    (path) =>
      !exists(NodePath.join(input.worktreePath, path)) &&
      input.sources.some((source) => exists(NodePath.join(source, path))),
  );
};

const listSome = (paths: ReadonlyArray<string>): string => {
  const rest = paths.length - MAX_LISTED;
  return `${paths.slice(0, MAX_LISTED).join(", ")}${rest > 0 ? ` and ${rest} more` : ""}`;
};

/** A fresh worktree only has untracked files the setup script wrote, so those are not lost work. */
export const unseenChanges = (
  own: ReadonlyArray<ChangedFile>,
  fresh: ReadonlyArray<ChangedFile>,
): ReadonlyArray<string> => {
  const produced = new Set(fresh.filter((file) => file.untracked).map((file) => file.path));
  return own
    .filter((file) => !(file.untracked && produced.has(file.path)))
    .map((file) => file.path);
};

const ADVICE =
  "Scope the brief to committed files. Do not commit, copy, or push uncommitted work unless the user asked for it.";

export const uncommittedWorkWarnings = (input: {
  readonly checkout: string;
  readonly unseen: ReadonlyArray<string>;
  readonly base: string | undefined;
  readonly missing: ReadonlyArray<string>;
}): ReadonlyArray<DelegationWarning> => {
  const warnings: Array<DelegationWarning> = [];
  if (input.missing.length > 0) {
    warnings.push({
      code: "brief_files_missing",
      message: `The brief names files that are not in the worker's worktree: ${listSome(input.missing)}. They are uncommitted, ignored, or absent from the base branch. ${ADVICE}`,
    });
  }
  if (input.unseen.length > 0) {
    warnings.push({
      code: "uncommitted_changes",
      message: `${input.checkout} has uncommitted changes (${listSome(input.unseen)}). The worker's worktree starts from ${input.base ?? "committed history"} and cannot see them. ${ADVICE}`,
    });
  }
  return warnings;
};
