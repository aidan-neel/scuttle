import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { WorktreeSettings } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { sanitizeSlug } from "@scuttle/shared/worktreeSlug";
import { runGit } from "./gitWorktree.ts";

const MAX_NAME_ATTEMPTS = 20;

export const listLocalBranches = (repoRoot: string) =>
  runGit(repoRoot, ["for-each-ref", "--format=%(refname:lstrip=2)", "refs/heads/"]).pipe(
    Effect.map((res) =>
      res.exitCode === 0 ? res.stdout.split(/\r?\n/).filter((name) => name.length > 0) : [],
    ),
  );

export const findBranchConflict = (
  existing: ReadonlyArray<string>,
  branch: string,
): string | null => {
  const wanted = branch.toLowerCase();
  const found = existing.find((name) => {
    const have = name.toLowerCase();
    return have === wanted || wanted.startsWith(`${have}/`) || have.startsWith(`${wanted}/`);
  });
  return found ?? null;
};

export const describeBranchConflict = (
  branch: string,
  conflict: string,
  checkedOutAt: string | undefined,
): string => {
  if (conflict.toLowerCase() !== branch.toLowerCase()) {
    return `Branch "${branch}" can't be created because branch "${conflict}" exists. Pick another name.`;
  }
  return checkedOutAt === undefined
    ? `Branch "${conflict}" already exists. Pick another name, or check it out and attach that worktree.`
    : `Branch "${conflict}" already exists and is checked out at ${checkedOutAt}. Attach that worktree or pick another name.`;
};

export const pickFreeName = (input: {
  readonly root: string;
  readonly settings: WorktreeSettings;
  readonly leaf: string;
  readonly requestedBranch: string | undefined;
  readonly localBranches: ReadonlyArray<string>;
}) => {
  const { settings, requestedBranch, localBranches } = input;
  const dir = NodePath.join(settings.worktreeRoot, sanitizeSlug(NodePath.basename(input.root)));
  const candidate = (attempt: number) => {
    const leaf = attempt === 1 ? input.leaf : `${input.leaf}-${attempt}`;
    return {
      branch: requestedBranch ?? `${settings.branchPrefix}${leaf}`,
      worktreePath: NodePath.join(dir, leaf),
    };
  };

  for (let attempt = 1; attempt <= MAX_NAME_ATTEMPTS; attempt++) {
    const next = candidate(attempt);
    if (NodeFS.existsSync(next.worktreePath)) continue;
    if (requestedBranch !== undefined) return next;
    const taken = findBranchConflict(localBranches, next.branch);
    if (taken === null) return next;
    if (taken.toLowerCase() === next.branch.toLowerCase()) continue;
    // A `scuttle` branch blocks every `scuttle/...` name, so generated names fall back to `scuttle-...`.
    const flat = next.branch.replaceAll("/", "-");
    if (findBranchConflict(localBranches, flat) === null) return { ...next, branch: flat };
  }
  return candidate(1);
};
