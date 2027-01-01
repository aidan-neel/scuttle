import { createHash } from "node:crypto";
import { realpathSync } from "node:fs";
import type { ProofFreshness, ReviewTarget, TreeBinding } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import type { CommandRunner } from "../../gitForge/processRunner.ts";

const GIT_TIMEOUT_MS = 45_000;
const HASH_BATCH = 200;

const git = Effect.fn("Proof.git")(function* (
  run: CommandRunner,
  cwd: string,
  args: ReadonlyArray<string>,
) {
  const result = yield* run(["git", ...args], { cwd, timeoutMs: GIT_TIMEOUT_MS });
  return result.exitCode === 0 && !result.timedOut ? result.stdout : null;
});

/** Names the exact code in a checkout: its commit plus every tracked and untracked edit on top. */
export const readTreeBinding = Effect.fn("Proof.readTreeBinding")(function* (
  run: CommandRunner,
  cwd: string,
) {
  const head = yield* git(run, cwd, ["rev-parse", "--verify", "HEAD"]);
  const edits = yield* git(run, cwd, [
    "diff",
    "HEAD",
    "--binary",
    "--full-index",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
  ]);
  const untracked = yield* git(run, cwd, ["ls-files", "--others", "--exclude-standard", "-z"]);
  if (head === null || edits === null || untracked === null) return null;

  const branch = yield* git(run, cwd, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
  const hash = createHash("sha256").update(edits);
  const paths = untracked.split("\0").filter(Boolean).toSorted();
  for (let start = 0; start < paths.length; start += HASH_BATCH) {
    const batch = paths.slice(start, start + HASH_BATCH);
    const files = batch.filter((path) => !path.endsWith("/"));
    const contents = files.length
      ? yield* git(run, cwd, ["hash-object", "--no-filters", "--", ...files])
      : "";
    hash.update(JSON.stringify([batch, contents]));
  }
  return {
    worktreePath: cwd,
    branch: branch?.trim() || null,
    headSha: head.trim(),
    treeHash: hash.digest("hex"),
    dirty: edits.length > 0 || paths.length > 0,
  } satisfies TreeBinding;
});

export const proofFreshness = (bound: TreeBinding, now: TreeBinding | null): ProofFreshness => {
  if (now === null) return { kind: "stale", reason: "missing" };
  if (now.headSha !== bound.headSha) return { kind: "stale", reason: "commit" };
  return now.treeHash === bound.treeHash
    ? { kind: "current" }
    : { kind: "stale", reason: "worktree" };
};

const samePath = (a: string, b: string) => {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return a === b;
  }
};

/** The folder that holds the reviewed commit, or null when it is not checked out anywhere here. */
export const findProofCheckout = Effect.fn("Proof.findCheckout")(function* (
  run: CommandRunner,
  cwd: string,
  target: ReviewTarget,
) {
  if (target.kind === "uncommitted") return cwd;
  const ref = target.kind === "branch" ? target.headRef : target.headSha;
  if (!ref) return null;
  const sha = (yield* git(run, cwd, [
    "rev-parse",
    "--verify",
    "--quiet",
    "--end-of-options",
    `${ref}^{commit}`,
  ]))?.trim();
  const listed = sha ? yield* git(run, cwd, ["worktree", "list", "--porcelain"]) : null;
  if (!sha || listed === null) return null;

  const checkouts = listed.split(/\n\n+/).flatMap((entry) => {
    const path = /^worktree (.+)$/m.exec(entry)?.[1];
    const usable = !/^(?:bare|prunable)\b/m.test(entry);
    return path && usable && entry.includes(`\nHEAD ${sha}`) ? [path] : [];
  });
  return checkouts.find((path) => samePath(path, cwd)) ?? checkouts[0] ?? null;
});
