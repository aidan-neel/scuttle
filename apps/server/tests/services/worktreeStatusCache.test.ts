import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { listWorktrees, makeDirtyStatusCache } from "../../src/services/worktree/gitWorktree.ts";
import { gitSync, makeTempGitRepo } from "../support/gitRepo.ts";
import { useTempDirs } from "../support/tempDirs.ts";

describe("worktree dirty status in a repository with many worktrees", () => {
  const temp = useTempDirs();
  const addWorktrees = (count: number) => {
    const root = temp.make("scuttle-wt-status-");
    const repo = makeTempGitRepo(root, "repo");
    const paths = Array.from({ length: count }, (_, n) => NodePath.join(root, `wt-${n}`));
    for (const [n, path] of paths.entries()) {
      gitSync(repo, "worktree", "add", "-q", "-b", `feature/${n}`, path);
    }

    return { repo, first: paths[0]! };
  };

  it("lists at once, fills in status behind the reply, and refreshes it once it is old", async () => {
    const { repo, first } = addWorktrees(9);
    const scratch = NodePath.join(first, "scratch.txt");

    const program = Effect.gen(function* () {
      const cache = yield* makeDirtyStatusCache;
      const list = Effect.flatMap(listWorktrees(repo), (all) => cache.annotate(repo, all));
      const dirtyFlag = Effect.map(list, (all) => all[1]?.isDirty);
      const awaitFlag = (expected: boolean) =>
        Effect.gen(function* () {
          for (let attempt = 0; attempt < 200; attempt += 1) {
            if ((yield* dirtyFlag) === expected) return;
            yield* Effect.promise(() => Bun.sleep(20));
          }
          throw new Error(`status never became ${expected}`);
        });

      const cold = yield* list;
      expect(cold).toHaveLength(10);
      expect(cold.map((wt) => wt.isDirty)).toEqual(Array(10).fill(undefined));
      yield* awaitFlag(false);

      NodeFS.writeFileSync(scratch, "wip\n");
      expect(yield* dirtyFlag).toBe(false);
      expect(yield* cache.checkNow((yield* listWorktrees(repo))[1]!)).toBe(true);

      NodeFS.rmSync(scratch);
      expect(yield* dirtyFlag).toBe(true);
      yield* TestClock.adjust("21 seconds");
      yield* awaitFlag(false);
    });

    await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(TestClock.layer())));
  });

  it("waits for the first status when there are few worktrees, then answers from the cache and refreshes behind the reply", async () => {
    const { repo, first } = addWorktrees(2);

    const program = Effect.gen(function* () {
      const cache = yield* makeDirtyStatusCache;
      const flags = Effect.flatMap(listWorktrees(repo), (all) => cache.annotate(repo, all)).pipe(
        Effect.map((all) => all.map((wt) => wt.isDirty)),
      );
      expect(yield* flags).toEqual([false, false, false]);

      NodeFS.mkdirSync(NodePath.join(first, "build", "nested"), { recursive: true });
      NodeFS.writeFileSync(NodePath.join(first, "build", "nested", "out.txt"), "wip\n");
      expect(yield* flags).toEqual([false, false, false]);
      yield* TestClock.adjust("4 seconds");
      expect(yield* flags).toEqual([false, false, false]);
      for (let attempt = 0; attempt < 200; attempt += 1) {
        if ((yield* flags)[1] === true) break;
        yield* Effect.promise(() => Bun.sleep(20));
      }
      expect(yield* flags).toEqual([false, true, false]);
    });

    await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(TestClock.layer())));
  });

  it("answers from the cache without probing again inside the few-worktrees window", async () => {
    const { repo, first } = addWorktrees(2);

    const program = Effect.gen(function* () {
      const cache = yield* makeDirtyStatusCache;
      const flags = Effect.flatMap(listWorktrees(repo), (all) => cache.annotate(repo, all)).pipe(
        Effect.map((all) => all.map((wt) => wt.isDirty)),
      );
      yield* flags;

      NodeFS.writeFileSync(NodePath.join(first, "scratch.txt"), "wip\n");
      yield* TestClock.adjust("2 seconds");
      yield* Effect.promise(() => Bun.sleep(150));

      expect(yield* flags).toEqual([false, false, false]);
    });

    await Effect.runPromise(program.pipe(Effect.scoped, Effect.provide(TestClock.layer())));
  });
});
