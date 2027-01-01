import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { WorktreeEnvWarning, WorktreeFilesReport, WorktreeSlot } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { isEnvFileName } from "./envFile.ts";
import { type EnvFileText, rewriteEnvFiles } from "./envRewrite.ts";
import { canonicalPath, runGit } from "./gitWorktree.ts";

export const INCLUDE_FILE = ".worktreeinclude";
const DEFAULT_PATTERN = ".env*";
const MAX_FILES = 5_000;
const MAX_ENV_BYTES = 1_000_000;
const ARGS_PER_CALL = 200;

const listIncluded = Effect.fn("includeFiles.listIncluded")(function* (
  root: string,
  hasIncludeFile: boolean,
) {
  const listed = yield* runGit(root, [
    "ls-files",
    "--others",
    "--ignored",
    hasIncludeFile ? `--exclude-from=${INCLUDE_FILE}` : `--exclude=${DEFAULT_PATTERN}`,
    "-z",
    "--",
    ":(exclude,glob)**/node_modules/**",
  ]);
  const paths = listed.stdout.split("\0").filter((path) => path !== "" && !path.endsWith("/"));
  // The default pattern also matches a Python virtualenv folder named `.env`.
  return hasIncludeFile
    ? paths
    : paths.filter((path) => NodePath.posix.basename(path).startsWith(".env"));
});

/** The paths Git ignores in the new checkout. Copying any other would offer secrets for commit. */
const listIgnored = Effect.fn("includeFiles.listIgnored")(function* (
  worktreePath: string,
  paths: ReadonlyArray<string>,
) {
  const chunks = Array.from({ length: Math.ceil(paths.length / ARGS_PER_CALL) }, (_, index) =>
    paths.slice(index * ARGS_PER_CALL, (index + 1) * ARGS_PER_CALL),
  );
  const check = (some: ReadonlyArray<string>) =>
    runGit(worktreePath, ["-c", "core.quotePath=false", "check-ignore", "--", ...some]);
  const results = yield* Effect.forEach(chunks, (chunk) =>
    check(chunk).pipe(
      // Git gives up on the whole list when it cannot look at one path, such as one in a submodule.
      Effect.flatMap((result) =>
        result.exitCode > 1
          ? Effect.forEach(chunk, (path) => check([path]))
          : Effect.succeed([result]),
      ),
    ),
  );
  return new Set(results.flat().flatMap((result) => result.stdout.split(/\r?\n/)));
});

type LoadedFile =
  | { readonly kind: "env"; readonly mode: number; readonly file: EnvFileText }
  | { readonly kind: "copied"; readonly path: string }
  | { readonly kind: "exists" }
  | { readonly kind: "warning"; readonly warning: WorktreeEnvWarning };

const warning = (file: string, message: string): LoadedFile => ({
  kind: "warning",
  warning: { file, message },
});

const isPresent = (path: string): boolean =>
  NodeFS.lstatSync(path, { throwIfNoEntry: false }) !== undefined;

const isBehindLink = (worktree: string, path: string): boolean => {
  for (
    let folder = NodePath.posix.dirname(path);
    folder !== ".";
    folder = NodePath.posix.dirname(folder)
  ) {
    const info = NodeFS.lstatSync(NodePath.join(worktree, folder), { throwIfNoEntry: false });
    if (info?.isSymbolicLink()) return true;
  }
  return false;
};

const loadOrCopy = async (
  root: string,
  worktree: string,
  path: string,
  hasSlot: boolean,
): Promise<LoadedFile> => {
  const source = NodePath.join(root, path);
  const target = NodePath.join(worktree, path);
  if (isPresent(target)) return { kind: "exists" };
  const info = await NodeFS.promises.stat(source);
  if (!info.isFile()) return warning(path, "Not a regular file, so it was not copied.");
  if (isEnvFileName(NodePath.basename(path))) {
    if (!hasSlot) return warning(path, "No worktree slot is free, so this was not copied.");
    if (info.size > MAX_ENV_BYTES) return warning(path, "Too large to rewrite, so not copied.");
    const text = await NodeFS.promises.readFile(source, "utf8");
    return { kind: "env", mode: info.mode & 0o777, file: { path, text } };
  }
  await NodeFS.promises.mkdir(NodePath.dirname(target), { recursive: true });
  await NodeFS.promises.copyFile(
    source,
    target,
    NodeFS.constants.COPYFILE_FICLONE | NodeFS.constants.COPYFILE_EXCL,
  );
  return { kind: "copied", path };
};

const describeFailure = (cause: unknown): string =>
  `Could not copy it: ${cause instanceof Error && "code" in cause ? String(cause.code) : "unknown error"}.`;

const writeEnvFile = async (worktree: string, file: EnvFileText, mode: number) => {
  const target = NodePath.join(worktree, file.path);
  await NodeFS.promises.mkdir(NodePath.dirname(target), { recursive: true });
  await NodeFS.promises.writeFile(target, file.text, { flag: "wx", mode });
};

/**
 * Copies the ignored files a checkout needs but Git leaves behind. Env files are rewritten for the
 * slot on the way, and are never copied as they are.
 */
export const copyIncludedFiles = Effect.fn("includeFiles.copyIncludedFiles")(function* (input: {
  readonly root: string;
  readonly worktreePath: string;
  readonly slot: WorktreeSlot | null;
}) {
  const { root, slot } = input;
  const worktree = canonicalPath(input.worktreePath);
  const hasIncludeFile = NodeFS.existsSync(NodePath.join(root, INCLUDE_FILE));
  const source = hasIncludeFile ? ("worktreeinclude" as const) : ("default" as const);
  const found = yield* listIncluded(root, hasIncludeFile);
  const selected = found.slice(0, MAX_FILES);
  const linked = new Set(selected.filter((path) => isBehindLink(worktree, path)));
  const ignored = yield* listIgnored(
    worktree,
    selected.filter((path) => !linked.has(path)),
  );

  const attempt = (path: string, run: () => Promise<LoadedFile>) =>
    Effect.promise(() => run().catch((cause) => warning(path, describeFailure(cause))));
  const loaded = yield* Effect.forEach(
    selected,
    (path) => {
      if (linked.has(path)) {
        return Effect.succeed(warning(path, "Its folder is a link here, so it was not copied."));
      }
      if (!ignored.has(path)) {
        return Effect.succeed(warning(path, "Git does not ignore it here, so it was not copied."));
      }
      return attempt(path, () => loadOrCopy(root, worktree, path, slot !== null));
    },
    { concurrency: 8 },
  );

  const envFiles = loaded.flatMap((item) => (item.kind === "env" ? [item] : []));
  const rewritten =
    slot === null
      ? { files: [], changes: [], warnings: [] }
      : rewriteEnvFiles(
          envFiles.map((item) => item.file),
          slot,
        );
  const modes = new Map(envFiles.map((item) => [item.file.path, item.mode]));
  const written = yield* Effect.forEach(rewritten.files, (file) =>
    attempt(file.path, async () => {
      await writeEnvFile(worktree, file, modes.get(file.path) ?? 0o600);
      return { kind: "copied", path: file.path };
    }),
  );

  const outcomes = [...loaded, ...written];
  const warnings = [
    ...outcomes.flatMap((item) => (item.kind === "warning" ? [item.warning] : [])),
    ...rewritten.warnings,
  ];
  if (found.length > MAX_FILES) {
    warnings.push({
      file: INCLUDE_FILE,
      message: `Matches ${found.length} files. Only the first ${MAX_FILES} were copied.`,
    });
  }
  return {
    source,
    copied: outcomes.flatMap((item) => (item.kind === "copied" ? [item.path] : [])),
    changes: rewritten.changes,
    warnings,
  } satisfies WorktreeFilesReport;
});
