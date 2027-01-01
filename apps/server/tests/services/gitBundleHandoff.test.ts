import { afterEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
  existsSync,
  symlinkSync,
  mkdirSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  applyWorkingTreeBundle,
  captureWorkingTreeBundle,
} from "../../src/services/environment/gitBundleHandoff.ts";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", args, { cwd, encoding: "utf8" });
const setup = () => {
  const root = mkdtempSync(join(tmpdir(), "scuttle-bundle-"));
  dirs.push(root);
  const source = join(root, "src"),
    target = join(root, "dst");
  git(root, "init", "-q", "-b", "main", source);
  writeFileSync(join(source, "a"), "base\n");
  writeFileSync(join(source, ".gitignore"), "ignored\n");
  git(source, "add", ".");
  git(
    source,
    "-c",
    "user.name=Test",
    "-c",
    "user.email=test@example.invalid",
    "-c",
    "commit.gpgsign=false",
    "commit",
    "-qm",
    "base",
  );
  git(root, "clone", "-q", source, target);
  return { source, target, root };
};

test("restores the index, worktree and untracked binary separately", async () => {
  const { source, target } = setup();
  writeFileSync(join(source, "a"), "index\n");
  git(source, "add", "a");
  writeFileSync(join(source, "a"), "work\n");
  writeFileSync(join(source, "ignored"), "ignored");
  mkdirSync(join(source, "sub"));
  const bytes = Buffer.from([0, 255, 42]);
  writeFileSync(join(source, "sub/x y"), bytes, { mode: 0o755 });
  const bundle = await captureWorkingTreeBundle(source);
  expect(bundle.branch).toBe("main");
  expect(bundle.headSha).toBe(git(source, "rev-parse", "HEAD").trim());
  expect(await applyWorkingTreeBundle(target, bundle)).toEqual({
    appliedStaged: true,
    appliedUnstaged: true,
    writtenUntracked: 1,
    skippedFiles: [],
    warnings: [],
  });
  expect(git(target, "show", ":a")).toBe("index\n");
  expect(readFileSync(join(target, "a"), "utf8")).toBe("work\n");
  expect(readFileSync(join(target, "sub/x y"))).toEqual(bytes);
  if (process.platform !== "win32")
    expect(statSync(join(target, "sub/x y")).mode & 0o100).toBeTruthy();
  expect(existsSync(join(target, "ignored"))).toBe(false);
});

test("bounds serialized bytes and skips oversized files", async () => {
  const { source } = setup();
  writeFileSync(join(source, "big"), Buffer.alloc(2097153));
  writeFileSync(join(source, "medium"), Buffer.alloc(512));
  writeFileSync(join(source, "small"), "ok");
  const bundle = await captureWorkingTreeBundle(source, { maxBytes: 400 });
  expect(bundle.skippedFiles).toEqual(["big", "medium"]);
  expect(bundle.untrackedFiles.map((f) => f.path)).toEqual(["small"]);
  expect(Buffer.byteLength(JSON.stringify(bundle))).toBeLessThanOrEqual(400);
});

test("rejects traversal, git metadata, existing files and linked directories", async () => {
  const { source, target, root } = setup();
  const bundle = await captureWorkingTreeBundle(source);
  symlinkSync(root, join(target, "link"), "junction");
  const paths = [
    "../escape",
    join(root, "absolute"),
    ".git/fake",
    "sub/../bad",
    "..\\escape",
    "link/out",
    "a",
  ];
  const result = await applyWorkingTreeBundle(target, {
    ...bundle,
    untrackedFiles: paths.map((path) => ({ path, mode: 420, contentBase64: "eA==" })),
  });
  expect(result.writtenUntracked).toBe(0);
  expect(result.skippedFiles).toEqual(paths);
  expect(readFileSync(join(target, "a"), "utf8")).toBe("base\n");
  for (const name of ["escape", "absolute", "out", "dst/.git/fake", "dst/bad"])
    expect(existsSync(join(root, name))).toBe(false);
});
