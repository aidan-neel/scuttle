import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import {
  pickBaseRemote,
  resolveRequestedStart,
  resolveStartPoint,
} from "../../src/services/worktree/startPoint.ts";
import { gitSync, makeRepoWithLocalOrigin, makeTempGitRepo } from "../support/gitRepo.ts";
import { removeDir } from "../support/removeDir.ts";

describe("pickBaseRemote", () => {
  const pick = (overrides: Partial<Parameters<typeof pickBaseRemote>[0]>) =>
    pickBaseRemote({
      remotes: ["origin"],
      baseBranch: "main",
      upstreamRemote: "",
      upstreamMerge: "",
      hasLocalBranch: true,
      ...overrides,
    });

  it("uses the base branch's configured upstream before any default remote", () => {
    expect(
      pick({
        remotes: ["origin", "fork"],
        upstreamRemote: "fork",
        upstreamMerge: "refs/heads/trunk",
      }),
    ).toEqual({ remote: "fork", branch: "trunk" });
  });

  it("prefers origin, then the first remote, and returns null without remotes", () => {
    expect(pick({ remotes: ["upstream", "origin"] })).toEqual({ remote: "origin", branch: "main" });
    expect(pick({ remotes: ["upstream"] })).toEqual({ remote: "upstream", branch: "main" });
    expect(pick({ remotes: [] })).toBeNull();
  });

  it("splits a remote-qualified base only when no local branch has that name", () => {
    expect(pick({ baseBranch: "origin/release", hasLocalBranch: false })).toEqual({
      remote: "origin",
      branch: "release",
    });
    expect(pick({ baseBranch: "origin/release", hasLocalBranch: true })).toEqual({
      remote: "origin",
      branch: "origin/release",
    });
  });
});

describe("resolveStartPoint", () => {
  let root = "";
  const resolve = (repoRoot: string, baseBranch: string, startFromOrigin: boolean) =>
    Effect.runPromise(resolveStartPoint({ repoRoot, baseBranch, startFromOrigin }));
  const sha = (repo: string, ref: string) => gitSync(repo, "rev-parse", ref);

  beforeAll(() => {
    root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-sp-")));
  });

  afterAll(() => removeDir(root));

  it("fetches the base branch and starts from the fresh remote commit", async () => {
    const { repo, pushUpstreamCommit } = makeRepoWithLocalOrigin(root, "fresh");
    pushUpstreamCommit("remote-only.txt");

    const start = await resolve(repo, "main", true);

    expect(start).toEqual({ ref: "origin/main", fromOrigin: true });
    expect(sha(repo, "origin/main")).not.toBe(sha(repo, "main"));
    expect(gitSync(repo, "tag", "--list")).toBe("");
  });

  it("starts from the local base when start-from-origin is off, even if the remote is ahead", async () => {
    const { repo, pushUpstreamCommit } = makeRepoWithLocalOrigin(root, "local-first");
    pushUpstreamCommit("ahead.txt");

    expect(await resolve(repo, "main", false)).toEqual({ ref: "main", fromOrigin: false });
  });

  it("ignores a stale tracking ref once the remote branch is deleted", async () => {
    const { repo, origin } = makeRepoWithLocalOrigin(root, "stale");
    gitSync(repo, "push", "-q", "origin", "main:gone");
    gitSync(repo, "fetch", "-q", "origin");
    gitSync(repo, "remote", "set-head", "origin", "main");
    gitSync(origin, "branch", "-D", "gone");

    const start = await resolve(repo, "gone", true);

    expect(start).toEqual({ ref: "origin/main", fromOrigin: true });
  });

  it("never resolves a remote-qualified base to its stale tracking ref", async () => {
    const { repo, origin } = makeRepoWithLocalOrigin(root, "stale-qualified");
    gitSync(repo, "push", "-q", "origin", "main:gone");
    gitSync(repo, "fetch", "-q", "origin");
    gitSync(repo, "remote", "set-head", "origin", "main");
    gitSync(origin, "branch", "-D", "gone");

    expect(await resolve(repo, "origin/gone", true)).toEqual({
      ref: "origin/main",
      fromOrigin: true,
    });
  });

  it("skips a cached remote default branch that the remote no longer has", async () => {
    const { repo, origin } = makeRepoWithLocalOrigin(root, "stale-default");
    gitSync(repo, "push", "-q", "origin", "main:trunk");
    gitSync(repo, "fetch", "-q", "origin");
    gitSync(repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk");
    gitSync(origin, "branch", "-D", "trunk");

    expect(await resolve(repo, "nowhere", true)).toEqual({ ref: "HEAD", fromOrigin: false });
  });

  it("skips the cached default when it is the base branch the remote just reported gone", async () => {
    const { repo, origin } = makeRepoWithLocalOrigin(root, "stale-same-default");
    gitSync(repo, "push", "-q", "origin", "main:trunk");
    gitSync(repo, "fetch", "-q", "origin");
    gitSync(repo, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/trunk");
    gitSync(origin, "branch", "-D", "trunk");

    expect(await resolve(repo, "trunk", true)).toEqual({ ref: "HEAD", fromOrigin: false });
  });

  it("does not fetch a base name that isn't one literal branch", async () => {
    const { repo, origin } = makeRepoWithLocalOrigin(root, "wildcard");
    gitSync(repo, "push", "-q", "origin", "main:feat-a", "main:feat-b");
    gitSync(repo, "update-ref", "-d", "refs/remotes/origin/feat-a");
    gitSync(repo, "update-ref", "-d", "refs/remotes/origin/feat-b");

    expect(await resolve(repo, "feat-*", true)).toEqual({ ref: "HEAD", fromOrigin: false });
    expect(gitSync(repo, "branch", "-r", "--list", "origin/feat-*")).toBe("");
    expect(gitSync(origin, "branch", "--list", "feat-*")).not.toBe("");
  });

  it("uses the existing tracking ref when the remote can't be reached", async () => {
    const { repo } = makeRepoWithLocalOrigin(root, "offline");
    gitSync(repo, "fetch", "-q", "origin");
    gitSync(repo, "remote", "set-url", "origin", NodePath.join(root, "missing.git"));

    expect(await resolve(repo, "main", true)).toEqual({ ref: "origin/main", fromOrigin: true });
  });

  it("follows the base branch's upstream remote instead of origin", async () => {
    const { repo } = makeRepoWithLocalOrigin(root, "forked");
    const fork = NodePath.join(root, "forked-fork.git");
    gitSync(root, "clone", "-q", "--bare", NodePath.join(root, "forked-origin.git"), fork);
    gitSync(repo, "remote", "add", "fork", fork);
    gitSync(repo, "fetch", "-q", "fork");
    gitSync(repo, "branch", "-q", "--set-upstream-to=fork/main", "main");

    expect(await resolve(repo, "main", true)).toEqual({ ref: "fork/main", fromOrigin: true });
  });

  it("falls back to the local branch, then HEAD, in a repo without remotes", async () => {
    const repo = makeTempGitRepo(root, "no-remote");
    gitSync(repo, "branch", "feature");

    expect(await resolve(repo, "feature", true)).toEqual({ ref: "feature", fromOrigin: false });
    expect(await resolve(repo, "missing", true)).toEqual({ ref: "HEAD", fromOrigin: false });
    expect(await resolve(repo, "--upload-pack=x", true)).toEqual({
      ref: "HEAD",
      fromOrigin: false,
    });
  });

  it("falls back to the remote's default branch when the base exists nowhere", async () => {
    const { repo, pushUpstreamCommit } = makeRepoWithLocalOrigin(root, "default");
    gitSync(repo, "remote", "set-head", "origin", "main");
    pushUpstreamCommit("default-only.txt");

    expect(await resolve(repo, "nowhere", true)).toEqual({ ref: "origin/main", fromOrigin: true });
    expect(await resolve(repo, "nowhere", false)).toEqual({
      ref: "origin/main",
      fromOrigin: false,
    });
  });
});

describe("resolveRequestedStart", () => {
  let root = "";
  const resolve = (repoRoot: string, branch: string, startFromOrigin = true) =>
    Effect.runPromise(resolveRequestedStart({ repoRoot, branch, startFromOrigin }));

  beforeAll(() => {
    root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-rs-")));
  });

  afterAll(() => removeDir(root));

  it("finds a branch that exists only on origin, whatever the start-from-origin setting", async () => {
    const { repo } = makeRepoWithLocalOrigin(root, "remote-only");
    gitSync(repo, "push", "-q", "origin", "main:release");
    gitSync(repo, "update-ref", "-d", "refs/remotes/origin/release");

    const expected = { ref: "origin/release", fromOrigin: true };
    expect(await resolve(repo, "release", false)).toEqual(expected);
    expect(await resolve(repo, "release", true)).toEqual(expected);
  });

  it("starts from a local branch that was never pushed", async () => {
    const { repo } = makeRepoWithLocalOrigin(root, "local-only");
    gitSync(repo, "branch", "feature");

    expect(await resolve(repo, "feature")).toEqual({ ref: "feature", fromOrigin: false });
    expect(await resolve(repo, "HEAD")).toEqual({ ref: "HEAD", fromOrigin: false });
  });

  it("names a branch that exists nowhere instead of picking the default", async () => {
    const { repo } = makeRepoWithLocalOrigin(root, "nowhere");
    gitSync(repo, "remote", "set-head", "origin", "main");

    await expect(resolve(repo, "mian")).rejects.toThrow(
      'Branch "mian" was not found locally or on origin.',
    );
    await expect(resolve(repo, "mian", false)).rejects.toThrow('Branch "mian"');
  });

  it("rejects a branch origin deleted, though a stale tracking ref is left", async () => {
    const { repo, origin } = makeRepoWithLocalOrigin(root, "deleted");
    gitSync(repo, "push", "-q", "origin", "main:gone");
    gitSync(repo, "fetch", "-q", "origin");
    gitSync(origin, "branch", "-D", "gone");

    await expect(resolve(repo, "gone")).rejects.toThrow("or on origin");
  });

  it("says when origin could not be reached, and still uses what it last fetched", async () => {
    const { repo } = makeRepoWithLocalOrigin(root, "offline-requested");
    gitSync(repo, "fetch", "-q", "origin");
    gitSync(repo, "remote", "set-url", "origin", NodePath.join(root, "missing.git"));

    expect(await resolve(repo, "main")).toEqual({ ref: "origin/main", fromOrigin: true });
    await expect(resolve(repo, "mian")).rejects.toThrow("origin could not be reached");
  });

  it("rejects names Git would read as an option or cannot store", async () => {
    const repo = makeTempGitRepo(root, "invalid");

    await expect(resolve(repo, "--upload-pack=x")).rejects.toThrow("not a valid branch name");
    await expect(resolve(repo, "feat-*")).rejects.toThrow("not a valid branch name");
  });
});
