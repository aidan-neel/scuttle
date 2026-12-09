import { describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import * as GitService from "../../src/services/GitService.ts";
import { gitSync, makeTempGitRepo } from "../support/gitRepo.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const run = <A>(program: Effect.Effect<A, unknown, GitService.GitService>) =>
  Effect.runPromise(
    program.pipe(Effect.provide(GitService.layer), Effect.provide(TestClock.layer())),
  );

describe("GitService.listBranches cache", () => {
  const temp = useTempDirs();
  const makeRepo = () => makeTempGitRepo(temp.make("scuttle-branch-cache-"), "repo");

  it("serves repeat calls inside the TTL from one git run, then re-reads once it expires", async () => {
    const repo = makeRepo();

    const names = await run(
      Effect.gen(function* () {
        const git = yield* GitService.GitService;
        const first = yield* git.listBranches(repo);
        gitSync(repo, "branch", "feature/added");
        const cached = yield* git.listBranches(repo);
        yield* TestClock.adjust("4 seconds");
        const expired = yield* git.listBranches(repo);

        return [first, cached, expired].map((list) => list.map((branch) => branch.name));
      }),
    );

    expect(names).toEqual([["main"], ["main"], ["main", "feature/added"]]);
  });

  it("shares one lookup between concurrent callers", async () => {
    const repo = makeRepo();

    const lists = await run(
      Effect.gen(function* () {
        const git = yield* GitService.GitService;
        return yield* Effect.all([git.listBranches(repo), git.listBranches(repo)], {
          concurrency: "unbounded",
        });
      }),
    );

    expect(lists[0]).toBe(lists[1]);
  });

  it("drops the cache after a checkout and on invalidateBranches", async () => {
    const repo = makeRepo();
    gitSync(repo, "branch", "other");

    const current = await run(
      Effect.gen(function* () {
        const git = yield* GitService.GitService;
        yield* git.listBranches(repo);
        yield* git.checkout(repo, { branch: "other" });
        const afterCheckout = (yield* git.listBranches(repo)).find((branch) => branch.isCurrent);
        gitSync(repo, "branch", "later");
        yield* git.invalidateBranches;
        const names = (yield* git.listBranches(repo)).map((branch) => branch.name);

        return { afterCheckout: afterCheckout?.name, names };
      }),
    );

    expect(current.afterCheckout).toBe("other");
    expect(current.names).toContain("later");
  });

  it("finds the default branch without an origin when main exists", async () => {
    const repo = makeRepo();
    gitSync(repo, "checkout", "-q", "-b", "topic");

    const inspection = await run(
      Effect.gen(function* () {
        const git = yield* GitService.GitService;
        return yield* git.inspectRepo(repo);
      }),
    );

    expect(inspection).toMatchObject({
      isGitRepo: true,
      defaultBranch: "main",
      currentBranch: "topic",
    });
  });
});
