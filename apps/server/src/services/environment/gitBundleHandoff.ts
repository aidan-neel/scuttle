import { execFile } from "node:child_process";
import { constants } from "node:fs";
import { lstat, mkdir, open, realpath } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import * as Schema from "effect/Schema";

const maxFileBytes = 2 * 1024 * 1024;
const defaultBudget = 10 * 1024 * 1024;
const UntrackedFile = Schema.Struct({
  path: Schema.String,
  contentBase64: Schema.String.check(Schema.isBase64()),
  mode: Schema.Int,
});
export const HandoffBundle = Schema.Struct({
  headSha: Schema.String,
  branch: Schema.NullOr(Schema.String),
  stagedPatch: Schema.String,
  unstagedPatch: Schema.String,
  untrackedFiles: Schema.Array(UntrackedFile),
  skippedFiles: Schema.Array(Schema.String),
});
export type HandoffBundle = typeof HandoffBundle.Type;

export class GitBundleError extends Schema.TaggedError<GitBundleError>()("GitBundleError", {
  message: Schema.String,
}) {}

const run = promisify(execFile);
const git = async (cwd: string, args: string[], maxBuffer = defaultBudget) => {
  const { stdout } = await run("git", args, { cwd, maxBuffer, encoding: "buffer", timeout: 45000 });
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(stdout);
};

const rootOf = async (cwd: string) =>
  realpath((await git(cwd, ["rev-parse", "--show-toplevel"])).replace(/\r?\n$/, ""));
const safeParts = (path: string) => {
  const parts = path.split("/");
  if (
    /[\\:\0]/.test(path) ||
    parts.some(
      (part) =>
        !part || part === "." || part === ".." || /^\.git$/i.test(part) || /[. ]$/.test(part),
    )
  )
    return null;
  return parts;
};

const readFileEntry = async (root: string, path: string, remaining: number) => {
  if (!safeParts(path)) return null;
  const full = join(root, path);
  const info = await lstat(full);
  if (!info.isFile() || info.size > maxFileBytes || 4 * Math.ceil(info.size / 3) > remaining)
    return null;
  const file = await open(full, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const bytes = await file.readFile();
    if (bytes.length > maxFileBytes) return null;
    return { path, mode: info.mode & 0o777, contentBase64: bytes.toString("base64") };
  } finally {
    await file.close();
  }
};

const size = (value: unknown) => Buffer.byteLength(JSON.stringify(value));

export const captureWorkingTreeBundle = async (
  cwd: string,
  options: { readonly maxBytes?: number } = {},
): Promise<HandoffBundle> => {
  const budget = options.maxBytes ?? defaultBudget;
  if (!Number.isSafeInteger(budget) || budget <= 0)
    throw new GitBundleError({ message: "Invalid handoff byte limit." });
  const root = await rootOf(cwd);
  const diff = [
    "diff",
    "--binary",
    "--no-ext-diff",
    "--no-textconv",
    "--no-color",
    "--src-prefix=a/",
    "--dst-prefix=b/",
  ];
  const untrackedFiles: Array<typeof UntrackedFile.Type> = [];
  const skippedFiles: string[] = [];
  const bundle = {
    headSha: (await git(root, ["rev-parse", "--verify", "HEAD"])).trim(),
    branch: (await git(root, ["branch", "--show-current"])).trim() || null,
    stagedPatch: await git(root, [...diff, "--cached"], budget),
    unstagedPatch: await git(root, diff, budget),
    untrackedFiles,
    skippedFiles,
  };
  const paths = (await git(root, ["ls-files", "--others", "--exclude-standard", "-z"]))
    .split("\0")
    .filter(Boolean);
  // Reserve room for every skipped name before spending the budget on contents.
  let remaining = budget - size({ ...bundle, skippedFiles: paths });
  if (remaining < 0)
    throw new GitBundleError({
      message: "Tracked edits and filenames exceed the handoff byte limit.",
    });
  for (const path of paths) {
    const entry = await readFileEntry(root, path, remaining);
    const cost = entry
      ? size(entry) -
        size(path) +
        Number(untrackedFiles.length > 0) -
        Number(paths.length - untrackedFiles.length > 1)
      : 0;
    if (!entry || cost > remaining) {
      skippedFiles.push(path);
      continue;
    }
    remaining -= cost;
    untrackedFiles.push(entry);
  }
  return bundle;
};

const writeEntry = async (root: string, entry: typeof UntrackedFile.Type) => {
  const parts = safeParts(entry.path);
  const name = parts?.pop();
  if (!parts || !name) throw new GitBundleError({ message: "Unsafe handoff path." });
  const bytes = Buffer.from(entry.contentBase64, "base64");
  if (bytes.length > maxFileBytes)
    throw new GitBundleError({ message: "Untracked file exceeds the size limit." });
  let dir = root;
  for (const part of parts) {
    dir = join(dir, part);
    try {
      await mkdir(dir);
    } catch (error) {
      if (!(error instanceof Error && "code" in error && error.code === "EEXIST")) throw error;
    }
    if (!(await lstat(dir)).isDirectory())
      throw new GitBundleError({ message: "Unsafe handoff directory." });
  }
  const file = await open(join(dir, name), "wx", entry.mode & 0o777);
  try {
    await file.writeFile(bytes);
  } finally {
    await file.close();
  }
};

export const applyWorkingTreeBundle = async (targetCwd: string, input: HandoffBundle) => {
  const bundle = Schema.decodeUnknownSync(HandoffBundle)(input);
  const root = await rootOf(targetCwd);
  const warnings: string[] = [];
  const skippedFiles = [...bundle.skippedFiles];
  let writtenUntracked = 0;
  if ((await git(root, ["rev-parse", "--verify", "HEAD"])).trim() !== bundle.headSha)
    warnings.push("Target HEAD differs from the handoff commit.");
  const apply = async (patch: string, staged: boolean) => {
    if (!patch) return false;
    const proc = Bun.spawn(
      ["git", "apply", ...(staged ? ["--index"] : []), "--whitespace=nowarn", "-"],
      {
        cwd: root,
        stdin: Buffer.from(patch),
        stdout: "ignore",
        stderr: "pipe",
      },
    );
    const [code, stderr] = await Promise.all([proc.exited, new Response(proc.stderr).text()]);
    if (code === 0) return true;
    warnings.push(stderr.trim() || "Git could not apply the patch.");
    return false;
  };
  const appliedStaged = await apply(bundle.stagedPatch, true);
  const appliedUnstaged =
    (!bundle.stagedPatch || appliedStaged) && (await apply(bundle.unstagedPatch, false));
  for (const entry of bundle.untrackedFiles) {
    try {
      await writeEntry(root, entry);
      writtenUntracked++;
    } catch (error) {
      skippedFiles.push(entry.path);
      warnings.push(entry.path + ": " + String(error));
    }
  }
  return { appliedStaged, appliedUnstaged, writtenUntracked, skippedFiles, warnings };
};
