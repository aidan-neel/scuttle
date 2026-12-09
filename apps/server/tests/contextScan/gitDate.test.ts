import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  ageInDays,
  dateFile,
  mapWithConcurrency,
  readHeadSha,
} from "../../src/services/contextScan/gitDate.ts";
import { readHeadShaFromDisk } from "../../src/services/contextScan/gitHead.ts";
import { daysAgoIso, type Fixture, makeFixture, NOW_MS } from "./repoFixture.ts";

const FAR = Number.MAX_SAFE_INTEGER;

let fixture: Fixture;
afterEach(() => fixture.dispose());

describe("dateFile", () => {
  it("uses the last commit that touched the file, not the checkout time", async () => {
    fixture = makeFixture({ git: true });
    fixture.write("AGENTS.md", "v1");
    fixture.commit("old", 200);
    fixture.write("other.md", "later");
    fixture.commit("newer", 5);
    const head = await readHeadSha(fixture.dir);
    const date = await dateFile({
      cwd: fixture.dir,
      relPath: "AGENTS.md",
      mtimeMs: NOW_MS,
      headSha: head,
      deadlineAtMs: FAR,
    });
    expect(date.lastModifiedIso).toBe(daysAgoIso(200));
    expect(date.lastCommitSha).toMatch(/^[0-9a-f]{40}$/);
  });

  it("falls back to the file mtime for an untracked file in a git checkout", async () => {
    fixture = makeFixture({ git: true });
    fixture.write("README.md", "x");
    fixture.commit("init", 10);
    fixture.write("AGENTS.md", "untracked");
    const mtimeMs = NOW_MS - 3 * 86_400_000;
    const headSha = await readHeadSha(fixture.dir);
    const date = await dateFile({
      cwd: fixture.dir,
      relPath: "AGENTS.md",
      mtimeMs,
      headSha,
      deadlineAtMs: FAR,
    });
    expect(date).toEqual({ lastModifiedIso: new Date(mtimeMs).toISOString() });
  });

  it("falls back to the file mtime outside a git checkout", async () => {
    fixture = makeFixture({ git: false });
    expect(await readHeadSha(fixture.dir)).toBeUndefined();
    const date = await dateFile({
      cwd: fixture.dir,
      relPath: "AGENTS.md",
      mtimeMs: NOW_MS,
      headSha: undefined,
      deadlineAtMs: FAR,
    });
    expect(date).toEqual({ lastModifiedIso: new Date(NOW_MS).toISOString() });
  });

  it("passes the path as one argument, so shell syntax in a name does nothing", async () => {
    fixture = makeFixture({ git: true });
    fixture.write("README.md", "x");
    fixture.commit("init", 1);
    const marker = NodePath.join(fixture.dir, "pwned");
    const relPath = `a; touch ${marker}; $(touch ${marker}).md`;
    await dateFile({
      cwd: fixture.dir,
      relPath,
      mtimeMs: NOW_MS,
      headSha: await readHeadSha(fixture.dir),
      deadlineAtMs: FAR,
    });
    expect(NodeFS.existsSync(marker)).toBe(false);
  });
});

describe("dateFile git scoping", () => {
  it("treats glob characters in a file name literally", async () => {
    fixture = makeFixture({ git: true });
    fixture.write("[web].md", "bracketed");
    fixture.commit("old bracketed", 200);
    fixture.write("w.md", "single letter");
    fixture.commit("new sibling", 5);
    const date = await dateFile({
      cwd: fixture.dir,
      relPath: "[web].md",
      mtimeMs: NOW_MS,
      headSha: await readHeadSha(fixture.dir),
      deadlineAtMs: FAR,
    });
    expect(date.lastModifiedIso).toBe(daysAgoIso(200));
  });

  it("reads history from the pinned HEAD, not from whatever the branch moved to", async () => {
    fixture = makeFixture({ git: true });
    fixture.write("AGENTS.md", "v1");
    const pinned = fixture.commit("v1", 100);
    fixture.write("AGENTS.md", "v2");
    fixture.commit("v2", 5);
    const date = await dateFile({
      cwd: fixture.dir,
      relPath: "AGENTS.md",
      mtimeMs: NOW_MS,
      headSha: pinned,
      deadlineAtMs: FAR,
    });
    expect(date).toEqual({ lastModifiedIso: daysAgoIso(100), lastCommitSha: pinned });
  });

  it("falls back to the file mtime without spawning git once the deadline has passed", async () => {
    fixture = makeFixture({ git: true });
    fixture.write("AGENTS.md", "v1");
    fixture.commit("v1", 100);
    const date = await dateFile({
      cwd: fixture.dir,
      relPath: "AGENTS.md",
      mtimeMs: NOW_MS,
      headSha: await readHeadSha(fixture.dir),
      deadlineAtMs: Date.now() - 1,
    });
    expect(date).toEqual({ lastModifiedIso: new Date(NOW_MS).toISOString() });
  });
});

describe("ageInDays", () => {
  it("floors whole days and never goes negative", () => {
    expect(ageInDays(daysAgoIso(91), NOW_MS)).toBe(91);
    expect(ageInDays(new Date(NOW_MS - 86_399_000).toISOString(), NOW_MS)).toBe(0);
    expect(ageInDays(new Date(NOW_MS + 86_400_000).toISOString(), NOW_MS)).toBe(0);
  });
});

describe("mapWithConcurrency", () => {
  it("keeps result order and never exceeds the limit", async () => {
    let running = 0;
    let peak = 0;
    const results = await mapWithConcurrency([5, 1, 4, 2, 3, 6], 2, async (n) => {
      running += 1;
      peak = Math.max(peak, running);
      await Bun.sleep(n);
      running -= 1;
      return n * 10;
    });
    expect(results).toEqual([50, 10, 40, 20, 30, 60]);
    expect(peak).toBe(2);
  });

  it("returns an empty list for no items", async () => {
    expect(await mapWithConcurrency([], 8, async () => 1)).toEqual([]);
  });
});

describe("readHeadSha", () => {
  const run = (cwd: string, args: ReadonlyArray<string>): string => {
    const res = Bun.spawnSync(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" });
    if (res.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${res.stderr.toString()}`);
    return res.stdout.toString().trim();
  };

  const seed = (): string => {
    fixture = makeFixture({ git: true });
    fixture.write("README.md", "x");
    return fixture.commit("init", 5);
  };

  it("returns the commit a loose branch ref points at", async () => {
    const sha = seed();
    expect(await readHeadSha(fixture.dir)).toBe(sha);
  });

  it("returns the commit of a detached HEAD", async () => {
    const sha = seed();
    run(fixture.dir, ["checkout", "-q", "--detach", sha]);
    expect(await readHeadSha(fixture.dir)).toBe(sha);
  });

  it("resolves a linked worktree through its gitdir file and commondir", async () => {
    seed();
    fixture.write("more.md", "y");
    const tip = fixture.commit("second", 1);
    const worktree = NodePath.join(NodeOS.tmpdir(), `ctxscan-wt-${process.pid}-${Date.now()}`);
    try {
      run(fixture.dir, ["worktree", "add", "-q", "-b", "feature", worktree, tip]);
      expect(NodeFS.statSync(NodePath.join(worktree, ".git")).isFile()).toBe(true);
      expect(await readHeadSha(worktree)).toBe(tip);
    } finally {
      NodeFS.rmSync(worktree, { recursive: true, force: true });
    }
  });

  it("falls back to git when the branch ref only lives in packed-refs", async () => {
    const sha = seed();
    run(fixture.dir, ["pack-refs", "--all"]);
    expect(NodeFS.existsSync(NodePath.join(fixture.dir, ".git/refs/heads/main"))).toBe(false);
    expect(await readHeadSha(fixture.dir)).toBe(sha);
  });

  it("resolves a nested subdirectory of a git checkout", async () => {
    const sha = seed();
    fixture.write("pkg/app/file.md", "z");
    expect(await readHeadSha(NodePath.join(fixture.dir, "pkg/app"))).toBe(sha);
  });

  it("returns undefined for an unborn branch", async () => {
    fixture = makeFixture({ git: true });
    expect(await readHeadSha(fixture.dir)).toBeUndefined();
  });
});

describe("readHeadShaFromDisk special files", () => {
  const posix = process.platform !== "win32" && NodeFS.existsSync("/dev/zero");

  const mkfifo = (path: string): void => {
    const res = Bun.spawnSync(["mkfifo", path], { stdout: "pipe", stderr: "pipe" });
    if (res.exitCode !== 0) throw new Error(`mkfifo ${path}: ${res.stderr.toString()}`);
  };

  it.skipIf(!posix)("returns undefined when .git is a symlink to /dev/zero", async () => {
    fixture = makeFixture({ git: false });
    NodeFS.symlinkSync("/dev/zero", NodePath.join(fixture.dir, ".git"));
    expect(await readHeadShaFromDisk(fixture.dir)).toBeUndefined();
  });

  it.skipIf(!posix)("returns undefined when .git is a FIFO", async () => {
    fixture = makeFixture({ git: false });
    mkfifo(NodePath.join(fixture.dir, ".git"));
    expect(await readHeadShaFromDisk(fixture.dir)).toBeUndefined();
  });

  it.skipIf(!posix)("returns undefined when .git/HEAD is a FIFO", async () => {
    fixture = makeFixture({ git: false });
    NodeFS.mkdirSync(NodePath.join(fixture.dir, ".git"));
    mkfifo(NodePath.join(fixture.dir, ".git", "HEAD"));
    expect(await readHeadShaFromDisk(fixture.dir)).toBeUndefined();
  });

  it("returns undefined when .git/HEAD is larger than 4 KiB", async () => {
    fixture = makeFixture({ git: false });
    fixture.write(".git/HEAD", `${"a".repeat(40)}${" ".repeat(5000)}`);
    expect(await readHeadShaFromDisk(fixture.dir)).toBeUndefined();
  });

  it("still reads a normal loose HEAD", async () => {
    fixture = makeFixture({ git: false });
    const sha = "b".repeat(40);
    fixture.write(".git/HEAD", `${sha}\n`);
    expect(await readHeadShaFromDisk(fixture.dir)).toBe(sha);
  });
});
