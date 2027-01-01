import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as Effect from "effect/Effect";
import { measureFolder, walkFolderBytes } from "../../../src/services/worktree/diskUsage.ts";
import {
  type ActiveWorktree,
  findOverlaps,
  tryMerge,
} from "../../../src/services/worktree/mergeOverlap.ts";
import { gitSync, makeTempGitRepo } from "../../support/gitRepo.ts";
import { useTempRoot } from "../../support/tempRoot.ts";

const temp = useTempRoot("scuttle-overlap-");
const LINES = Array.from({ length: 20 }, (_, n) => `line ${n}`);
const edited = (line: number, text: string) =>
  `${LINES.map((value, n) => (n === line ? text : value)).join("\n")}\n`;

const makeRepo = () =>
  makeTempGitRepo(temp.root(), "repo", {
    files: { "shared.txt": edited(-1, ""), "other.txt": "x\n" },
  });

const tree = (repo: string, branch: string) => {
  gitSync(repo, "worktree", "add", "-q", "-b", branch, temp.path(branch));
  const commit = () => {
    gitSync(temp.path(branch), "add", "-A");
    gitSync(temp.path(branch), "commit", "-qm", branch);
  };
  const describe = (): ActiveWorktree => ({
    path: temp.path(branch),
    branch,
    head: gitSync(temp.path(branch), "rev-parse", "HEAD"),
    threads: [branch],
  });
  return { commit, describe };
};

const check = (repo: string, ...trees: ReadonlyArray<ReturnType<typeof tree>>) =>
  Effect.runPromise(
    findOverlaps(
      repo,
      trees.map((item) => item.describe()),
    ),
  );

describe("worktree overlap", () => {
  it("finds a conflict between two branches and changes neither", async () => {
    const repo = makeRepo();
    const [a, b] = [tree(repo, "a"), tree(repo, "b")];
    temp.write("a/shared.txt", edited(3, "from a"));
    temp.write("b/shared.txt", edited(3, "from b"));
    a.commit();
    b.commit();
    const heads = [a.describe().head, b.describe().head];
    expect(await check(repo, a, b)).toEqual([
      {
        left: { path: temp.path("a"), branch: "a", threads: ["a"] },
        right: { path: temp.path("b"), branch: "b", threads: ["b"] },
        risk: "conflict",
        checkedBy: "merge-tree",
        files: [{ path: "shared.txt", status: "conflict" }],
      },
    ]);
    expect([a.describe().head, b.describe().head]).toEqual(heads);
    expect(gitSync(repo, "status", "--porcelain")).toBe("");
  });

  it("says when the same file merges cleanly, and lists conflicts first", async () => {
    const repo = makeRepo();
    const [a, b, c] = [tree(repo, "a"), tree(repo, "b"), tree(repo, "c")];
    temp.write("a/shared.txt", edited(1, "from a"));
    temp.write("b/shared.txt", edited(18, "from b"));
    temp.write("c/shared.txt", edited(18, "from c"));
    for (const item of [a, b, c]) item.commit();
    const found = await check(repo, a, b, c);
    expect(found.map(({ left, right, risk }) => [left.branch, right.branch, risk])).toEqual([
      ["b", "c", "conflict"],
      ["a", "b", "overlap"],
      ["a", "c", "overlap"],
    ]);
    expect(found[1]?.files).toEqual([{ path: "shared.txt", status: "merges" }]);
  });

  it("counts uncommitted and new files", async () => {
    const repo = makeRepo();
    const [a, b] = [tree(repo, "a"), tree(repo, "b")];
    temp.write("a/shared.txt", edited(3, "from a"));
    a.commit();
    temp.write("a/new file.txt", "a");
    temp.write("b/new file.txt", "b");
    temp.write("b/shared.txt", edited(3, "from b"));
    expect(await check(repo, a, b)).toMatchObject([
      {
        risk: "overlap",
        checkedBy: "files",
        files: [
          { path: "new file.txt", status: "uncommitted" },
          { path: "shared.txt", status: "uncommitted" },
        ],
      },
    ]);
  });

  it("ignores branches that touch different files or nothing", async () => {
    const repo = makeRepo();
    const [a, b, idle] = [tree(repo, "a"), tree(repo, "b"), tree(repo, "idle")];
    temp.write("a/shared.txt", edited(3, "from a"));
    temp.write("b/other.txt", "from b\n");
    a.commit();
    b.commit();
    expect(await check(repo, a, b, idle)).toEqual([]);
  });

  it("falls back when Git cannot merge the commits", async () => {
    const repo = makeRepo();
    expect(await Effect.runPromise(tryMerge(repo, "HEAD", "no-such-commit"))).toEqual({
      kind: "unknown",
    });
  });
});

describe("disk usage", () => {
  it("measures a folder, and falls back without du", async () => {
    temp.write("tree/a.txt", "x".repeat(8_000));
    temp.write("tree/deep/b.txt", "x".repeat(2_000));
    NodeFS.linkSync(temp.path("tree/a.txt"), temp.path("tree/linked.txt"));
    const folder = temp.path("tree");
    expect(await walkFolderBytes(folder)).toBe(10_000);
    const missing = () =>
      Effect.succeed({ exitCode: 127, stdout: "", stderr: "", timedOut: false });
    expect(await Effect.runPromise(measureFolder(folder, missing))).toBe(10_000);
    expect(await Effect.runPromise(measureFolder(folder))).toBeGreaterThanOrEqual(10_000);
    expect(await Effect.runPromise(measureFolder(temp.path("gone")))).toBeNull();
  });
});
