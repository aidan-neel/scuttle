import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import { captureSnapshot } from "../../src/services/CheckpointService.ts";
import { gitSync } from "../support/gitRepo.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const FILES = { "a.txt": "a0\n", "b.txt": "b0\n", ".gitignore": "*.log\n" };

const snapshotFiles = async (repo: string) => {
  const snapshot = await Effect.runPromise(captureSnapshot({ cwd: repo }));
  const oid = snapshot!.commitOid;
  const leftovers = NodeFS.readdirSync(NodePath.join(repo, ".git"));
  expect(leftovers.filter((name) => name.startsWith("scuttle-ckpt"))).toEqual([]);
  const names = gitSync(repo, "ls-tree", "-r", "--name-only", oid).split("\n");

  return Object.fromEntries(
    names.map((name) => [name, gitSync(repo, "cat-file", "-p", `${oid}:${name}`)]),
  );
};

describe("checkpoint snapshots seeded from the repository index", () => {
  const temp = useTempDirs();
  const makeRepo = () => temp.gitRepo("scuttle-ckpt-seed-", FILES).repo;
  const write = (repo: string, file: string, text: string) =>
    NodeFS.writeFileSync(NodePath.join(repo, file), text);
  const baseline = { ".gitignore": "*.log", "a.txt": "a0", "b.txt": "b0" };

  it("captures a clean checkout as HEAD", async () => {
    expect(await snapshotFiles(makeRepo())).toEqual(baseline);
  });

  it("captures modified, untracked, and deleted files and leaves the real index alone", async () => {
    const repo = makeRepo();
    write(repo, "a.txt", "a1\n");
    write(repo, "new.txt", "new\n");
    write(repo, "debug.log", "ignored\n");
    NodeFS.rmSync(NodePath.join(repo, "b.txt"));
    const index = NodeFS.readFileSync(NodePath.join(repo, ".git", "index"));

    expect(await snapshotFiles(repo)).toEqual({
      ".gitignore": "*.log",
      "a.txt": "a1",
      "new.txt": "new",
    });
    expect(NodeFS.readFileSync(NodePath.join(repo, ".git", "index"))).toEqual(index);
  });

  it("captures a same-size edit made right after the index was written", async () => {
    const repo = makeRepo();
    write(repo, "a.txt", "a1\n");
    gitSync(repo, "add", "a.txt");
    write(repo, "a.txt", "a2\n");

    expect((await snapshotFiles(repo))["a.txt"]).toBe("a2");
  });

  it("leaves out a force-added ignored file that HEAD does not have", async () => {
    const repo = makeRepo();
    write(repo, "forced.log", "secret\n");
    gitSync(repo, "add", "-f", "forced.log");
    write(repo, "a.txt", "a1\n");

    expect(await snapshotFiles(repo)).toEqual({ ...baseline, "a.txt": "a1" });
  });

  it("keeps a committed file that was unstaged and is now ignored", async () => {
    const repo = makeRepo();
    gitSync(repo, "rm", "-q", "--cached", "b.txt");
    write(repo, ".gitignore", "*.log\nb.txt\n");
    write(repo, "b.txt", "b1\n");

    expect((await snapshotFiles(repo))["b.txt"]).toBe("b1");
  });

  it.each(["--assume-unchanged", "--skip-worktree"])(
    "captures local edits to a file marked %s",
    async (flag) => {
      const repo = makeRepo();
      gitSync(repo, "update-index", flag, "b.txt");
      write(repo, "b.txt", "local\n");
      write(repo, "a.txt", "a1\n");

      expect(await snapshotFiles(repo)).toEqual({ ...baseline, "a.txt": "a1", "b.txt": "local" });
    },
  );

  it("captures an unresolved merge conflict as the working tree shows it", async () => {
    const repo = makeRepo();
    gitSync(repo, "checkout", "-q", "-b", "other");
    write(repo, "a.txt", "theirs\n");
    gitSync(repo, "commit", "-qam", "theirs");
    gitSync(repo, "checkout", "-q", "main");
    write(repo, "a.txt", "ours\n");
    gitSync(repo, "commit", "-qam", "ours");
    expect(() => gitSync(repo, "merge", "other")).toThrow();

    expect((await snapshotFiles(repo))["a.txt"]).toContain("<<<<<<< HEAD");
  });

  it("still captures when the index is missing", async () => {
    const repo = makeRepo();
    NodeFS.rmSync(NodePath.join(repo, ".git", "index"));
    write(repo, "a.txt", "a1\n");
    write(repo, "new.txt", "new\n");

    expect(await snapshotFiles(repo)).toEqual({ ...baseline, "a.txt": "a1", "new.txt": "new" });
  });
});
