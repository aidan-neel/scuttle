import type { ReviewDiffFile, ReviewTarget } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { isSafeRepoPath } from "../gitForge/gitParse.ts";
import type { CommandRunner } from "../gitForge/processRunner.ts";
import { reviewError } from "./reviewError.ts";
import { readProjectFile } from "./reviewGuidelines.ts";

export const command = Effect.fn("Review.command")(function* (
  run: CommandRunner,
  cwd: string,
  args: readonly string[],
) {
  const result = yield* run(args, { cwd, timeoutMs: 45000 });
  if (result.exitCode !== 0 || result.timedOut)
    return yield* reviewError(
      `${args[0]} ${args[1]} failed${result.timedOut ? " (timeout)" : ""}. Check the repository and credentials.`,
    );
  return result.stdout;
});

export function* changedLines(patch: string) {
  let next: number | undefined;
  for (const line of patch.split("\n")) {
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) next = Number(hunk[1]);
    else if (next !== undefined && line.startsWith("+"))
      yield { line: next++, text: line.slice(1) };
    else if (next !== undefined && line.startsWith(" ")) next++;
  }
}

const fileName = (name: string) => {
  if (!name.startsWith('"')) return name.replace(/\t$/, "");
  const bytes = name
    .slice(1, -1)
    .replace(/\\([0-7]{3}|.)/g, (_, escaped: string) =>
      escaped.length === 3
        ? String.fromCharCode(parseInt(escaped, 8))
        : escaped === "t"
          ? "\t"
          : escaped === "n"
            ? "\n"
            : escaped,
    );
  return Buffer.from(bytes, "latin1").toString();
};

export const parseReviewDiff = (
  raw: string,
  ignoredPaths: readonly string[] = [],
  maxChars = 120000,
  maxFiles = 120,
) => {
  const files: ReviewDiffFile[] = [];
  const ignored = ignoredPaths.map((pattern) => new Bun.Glob(pattern.trim().replace(/^\//, "")));
  let filesOmitted = 0;
  let remaining = maxChars;
  for (const patch of raw.split(/(?=^diff --git )/m)) {
    if (!patch.startsWith("diff --git ")) continue;
    const header = patch.split(/^@@ /m, 1)[0] ?? "";
    const pair = /^diff --git (.+?) ("?b\/.+)$/m.exec(header);
    const oldName = /^--- (.+)$/m.exec(header)?.[1] ?? pair?.[1] ?? "";
    const newName = /^\+\+\+ (.+)$/m.exec(header)?.[1] ?? pair?.[2] ?? "";
    const before = fileName(oldName).replace(/^a\//, "");
    const after = fileName(newName).replace(/^b\//, "");
    const deleted = after === "/dev/null" || /^deleted file mode /m.test(header);
    const added = before === "/dev/null" || /^new file mode /m.test(header);
    const path = deleted ? before : after;
    if (
      !isSafeRepoPath(path) ||
      path.includes("\\") ||
      ignored.some((glob) => glob.match(path) || glob.match(before)) ||
      files.length >= maxFiles ||
      patch.length > remaining ||
      (!/^@@ /m.test(patch) && !/^rename from /m.test(header))
    ) {
      filesOmitted++;
      continue;
    }
    remaining -= patch.length;
    const renamed = !added && !deleted && before !== after;
    const body = patch.slice(header.length);
    files.push({
      path,
      ...(renamed ? { oldPath: before } : {}),
      status: deleted ? "deleted" : added ? "added" : renamed ? "renamed" : "modified",
      additions: body.match(/^\+/gm)?.length ?? 0,
      deletions: body.match(/^-/gm)?.length ?? 0,
      patch,
    });
  }
  return { files, filesOmitted, unifiedDiff: files.map((file) => file.patch).join("") };
};

export const reviewDiff = Effect.fn("Review.diff")(function* (
  run: CommandRunner,
  cwd: string,
  target: ReviewTarget,
  ignored: readonly string[],
) {
  const git = [
    "git",
    "-c",
    "core.quotePath=false",
    "diff",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    "--unified=12",
  ];
  if (
    target.kind === "branch" &&
    [target.baseRef, target.headRef].some(
      (ref) => !/^[\w@][\w./@~^-]*$/.test(ref) || ref.includes(".."),
    )
  )
    return yield* reviewError("Invalid branch reference.");
  const args =
    target.kind === "pull_request"
      ? [
          "gh",
          "pr",
          "diff",
          String(target.prNumber),
          "--repo",
          `github.com/${target.owner}/${target.repo}`,
          "--color",
          "never",
        ]
      : [
          ...git,
          ...(target.kind === "branch"
            ? [`${target.baseRef}...${target.headRef}`]
            : target.stagedOnly
              ? ["--cached"]
              : []),
          "--",
        ];
  return parseReviewDiff(yield* command(run, cwd, args), ignored);
});

export const fileContext = Effect.fn("Review.fileContext")(function* (
  run: CommandRunner,
  cwd: string,
  target: ReviewTarget,
  path: string,
) {
  if (target.kind === "uncommitted" && !target.stagedOnly)
    return yield* readProjectFile(cwd, path, 1024 * 1024);
  const args =
    target.kind === "pull_request"
      ? [
          "gh",
          "api",
          `repos/${target.owner}/${target.repo}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${target.headSha}`,
          "--hostname",
          "github.com",
          "-H",
          "Accept: application/vnd.github.raw+json",
        ]
      : [
          "git",
          "show",
          "--no-textconv",
          `${target.kind === "branch" ? target.headRef : ""}:${path}`,
        ];
  return yield* command(run, cwd, args).pipe(Effect.orElseSucceed(() => ""));
});
