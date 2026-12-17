import * as FS from "node:fs";
import * as Path from "node:path";
import type { SelfDevChangedArea } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { canonicalPath, isDirty, runGit } from "../worktree/gitWorktree.ts";

const decodePackage = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Struct({ name: Schema.Literal("scuttle") })),
);

export const isScuttleRepoRoot = (dir: string): boolean => {
  const manifest = Path.join(dir, "package.json");
  try {
    const stat = FS.statSync(manifest, { throwIfNoEntry: false });
    if (!stat?.isFile() || stat.size > 1_000_000) return false;

    return (
      decodePackage(FS.readFileSync(manifest, "utf8"))._tag === "Some" &&
      ["web", "server"].every((app) =>
        FS.statSync(Path.join(dir, "apps", app, "package.json"), {
          throwIfNoEntry: false,
        })?.isFile(),
      )
    );
  } catch {
    return false;
  }
};

const gitText = Effect.fn("selfDev.gitText")(function* (dir: string, args: string[]) {
  const result = yield* runGit(dir, args);
  return result.exitCode === 0 ? result.stdout.trim() || null : null;
});

export const resolveGitCommonDir = Effect.fn("selfDev.resolveGitCommonDir")(function* (
  dir: string,
) {
  const common = yield* gitText(dir, ["rev-parse", "--git-common-dir"]);
  return common && canonicalPath(Path.resolve(dir, common));
});

export const verifyTrustedCheckout = Effect.fn("selfDev.verifyTrustedCheckout")(function* (
  trustedRepoRoot: string,
  candidateCwd: string,
) {
  if (!isScuttleRepoRoot(candidateCwd) || !isScuttleRepoRoot(trustedRepoRoot)) return false;

  const [trusted, candidate, root] = yield* Effect.all(
    [
      resolveGitCommonDir(trustedRepoRoot),
      resolveGitCommonDir(candidateCwd),
      gitText(candidateCwd, ["rev-parse", "--show-toplevel"]),
    ],
    { concurrency: "unbounded" },
  );

  if (
    !root ||
    canonicalPath(root) !== canonicalPath(candidateCwd) ||
    !trusted ||
    trusted !== candidate
  )
    return false;

  const trees = yield* runGit(trustedRepoRoot, ["worktree", "list", "--porcelain", "-z"]);
  return (
    trees.exitCode === 0 &&
    trees.stdout
      .split("\0")
      .some(
        (line) =>
          line.startsWith("worktree ") && canonicalPath(line.slice(9)) === canonicalPath(root),
      )
  );
});

const committedFiles = Effect.fn("selfDev.committedFiles")(function* (cwd: string, branch: string) {
  for (const ref of [`refs/remotes/origin/${branch}`, `refs/heads/${branch}`]) {
    const base = yield* gitText(cwd, ["merge-base", ref, "HEAD"]);
    if (!base) continue;

    const diff = yield* runGit(cwd, [
      "diff",
      "--name-only",
      "--no-renames",
      "-z",
      `${base}...HEAD`,
      "--",
    ]);
    if (diff.exitCode === 0) return diff.stdout.split("\0");
  }
  return [];
});

export const detectChangedAreas = Effect.fn("selfDev.detectChangedAreas")(function* (
  cwd: string,
  baseBranch = "main",
) {
  const [status, files] = yield* Effect.all(
    [
      runGit(cwd, ["status", "--porcelain", "--no-renames", "--untracked-files=all", "-z"]),
      committedFiles(cwd, baseBranch),
    ],
    { concurrency: "unbounded" },
  );
  for (const entry of status.stdout.split("\0")) files.push(entry.slice(3));

  const areas = new Set<SelfDevChangedArea>();
  const native = new Set<string>();
  for (const path of files) {
    const shared = /^packages\/(contracts|shared)\//.test(path);
    if (shared || path.startsWith("apps/web/") || path.startsWith("packages/client-runtime/"))
      areas.add("web");
    if (shared || path.startsWith("apps/server/")) areas.add("server");
    if (path.startsWith("apps/desktop/src-tauri/") || path.startsWith("crates/")) {
      native.add(path);
      areas.add("native");
    }
  }

  return { changedAreas: [...areas], nativeChangedFiles: [...native] };
});

export const readCheckoutRevision = (cwd: string) =>
  Effect.all(
    {
      branch: gitText(cwd, ["symbolic-ref", "--short", "-q", "HEAD"]),
      headSha: gitText(cwd, ["rev-parse", "--verify", "HEAD"]),
      dirty: isDirty(cwd),
    },
    { concurrency: "unbounded" },
  );
