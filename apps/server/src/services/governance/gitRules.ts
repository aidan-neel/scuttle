import { ask, deny, type InvocationRule } from "./policyTypes.ts";
import type { ShellInvocation } from "./shellCommands.ts";

const PROTECTED_BRANCH =
  /^(?:main|master|trunk|develop|production|prod|stable|release|releases)$|^(?:release|releases|hotfix)\//;
const GLOBAL_WITH_VALUE = /^(?:-C|-c|--git-dir|--work-tree|--namespace|--exec-path|--config-env)$/;

export const isProtectedBranch = (branch: string): boolean =>
  PROTECTED_BRANCH.test(branch.replace(/^refs\/heads\//, ""));

export interface GitCall {
  readonly subcommand: string;
  readonly args: ReadonlyArray<string>;
  readonly elsewhere: boolean;
  readonly setsConfig: boolean;
}

export const readGitCall = (invocation: ShellInvocation): GitCall | null => {
  if (invocation.name !== "git") return null;
  const words = invocation.args.map(({ value }) => value);
  let index = 0;
  while (words[index]?.startsWith("-")) index += GLOBAL_WITH_VALUE.test(words[index]!) ? 2 : 1;
  const globals = words.slice(0, index);
  return {
    subcommand: words[index] ?? "",
    args: words.slice(index + 1),
    elsewhere: globals.some((word) => /^(?:-C|--git-dir|--work-tree)/.test(word)),
    setsConfig: globals.some((word) => /^(?:-c|--config-env|--exec-path)/.test(word)),
  };
};

/** The branch checked out when each command runs, following `git checkout` and `git switch`. */
export const trackBranch = (branch: string | null, invocation: ShellInvocation): string | null => {
  const git = readGitCall(invocation);
  if (!git || (git.subcommand !== "checkout" && git.subcommand !== "switch")) return branch;
  if (git.args.includes("--")) return branch;
  const names = git.args.filter((arg) => !arg.startsWith("-"));
  return names[0] ?? branch;
};

const pushFloor = (args: ReadonlyArray<string>, branch: string | null) => {
  const words = args.filter((arg) => !arg.startsWith("-"));
  const refspecs = words.slice(1);
  const flags = args.filter((arg) => arg.startsWith("-"));
  const mirror = flags.includes("--mirror");
  const removes = flags.some((flag) => /^--delete$|^-[a-z]*d[a-z]*$/.test(flag));
  const forced =
    flags.some((flag) => /^--force|^-[a-zA-Z]*f[a-zA-Z]*$/.test(flag)) ||
    refspecs.some((spec) => spec.startsWith("+"));
  if (mirror) return deny("floor.force-push", "Mirrors over every remote branch.");

  const destinations = refspecs.map((spec) => {
    const [source = "", target] = spec.replace(/^\+/, "").split(":");
    const named = target ?? source;
    return named === "HEAD" ? (branch ?? named) : named;
  });
  const overwritten = refspecs.some((spec) => spec.startsWith(":")) || removes || forced;
  if (!overwritten) return null;
  const reached = destinations.length > 0 ? destinations : branch ? [branch] : [];
  const wide = forced && (flags.includes("--all") || flags.includes("--branches"));
  const hit = reached.find(isProtectedBranch);
  if (hit) return deny("floor.force-push", `Rewrites or deletes the protected branch ${hit}.`);
  if (wide) return deny("floor.force-push", "Force-pushes every branch, protected ones included.");
  return ask("builtin.force-push", "Rewrites or deletes a remote branch.");
};

export const gitFloor: InvocationRule = (invocation, context) => {
  const git = readGitCall(invocation);
  if (!git) return null;
  const branch = git.elsewhere || invocation.cwd !== context.cwd ? null : context.branch;
  if (git.subcommand === "push") return pushFloor(git.args, branch);
  if (git.subcommand === "reset" && git.args.includes("--hard"))
    return branch && isProtectedBranch(branch)
      ? deny("floor.hard-reset", `Hard-resets the protected branch ${branch}.`)
      : ask("builtin.hard-reset", "Discards local commits or changes.");
  if (
    git.subcommand === "branch" &&
    git.args.some((arg) => /^(?:-[a-zA-Z]*[dDfM]|--delete|--force)/.test(arg))
  )
    return git.args.some(isProtectedBranch)
      ? deny("floor.delete-branch", "Deletes or moves a protected branch.")
      : ask("builtin.delete-branch", "Deletes or moves a branch.");
  if (git.subcommand === "update-ref" && git.args.some(isProtectedBranch))
    return deny("floor.delete-branch", "Moves a protected branch by hand.");
  return null;
};

const PROTECTION = /\/(?:protection|rulesets?)(?:\/|\?|$)|branchProtectionRule|repositoryRuleset/i;
const MERGE =
  /\/pulls\/[^/]+\/merge(?:\?|$)|\/merges(?:\?|$)|mergePullRequest|enqueuePullRequest|enablePullRequestAutoMerge/i;

export const forgeFloor: InvocationRule = ({ name, args, hasInlineInput }) => {
  if (name !== "gh" && name !== "glab") return null;
  const words = args.map(({ value }) => value);
  const [group, action] = words.filter((word) => !word.startsWith("-"));
  if (group === "repo" && action === "delete")
    return deny("floor.repo-delete", "Deletes a hosted repository.");
  if ((group === "pr" || group === "mr") && action === "merge")
    return ask("floor.merge", "Merges a pull request.");
  if (group === "ruleset" && !["list", "view", "check"].includes(action ?? ""))
    return ask("floor.branch-protection", "Changes branch protection.");
  if (group !== "api") return null;
  const text = words.join(" ");
  const writes =
    hasInlineInput ||
    /(?:^|\s)(?:-X|--method)[=\s]*(?!get\b)\w+|(?:^|\s)-X(?!get\b)\w+|(?:^|\s)(?:-[fF]|--field|--raw-field|--input)\b/i.test(
      text,
    );
  if (!writes) return null;
  if (PROTECTION.test(text)) return ask("floor.branch-protection", "Changes branch protection.");
  if (MERGE.test(text)) return ask("floor.merge", "Merges a pull request.");
  return null;
};
