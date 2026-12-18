import { describe, expect, test } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import * as GitService from "../../src/services/GitService.ts";
import { makeSubprocessGate } from "../../src/services/gitStatus/concurrency.ts";
import { gitSync, makeTempGitRepo } from "../support/gitRepo.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const temp = useTempDirs();
const NO_HOSTS = { github: [], gitlab: [] };

interface SpawnRecorder {
  readonly calls: () => ReadonlyArray<string>;
  readonly reset: () => void;
  readonly restore: () => void;
}

const isGitArgv = (command: Parameters<typeof Bun.spawn>[0]): command is Array<string> => {
  if (!Array.isArray(command) || command.length === 0) return false;
  const first: unknown = command[0];
  if (typeof first !== "string") return false;
  const base = first.replace(/\\/g, "/").split("/").pop()?.toLowerCase();
  return base === "git" || base === "git.exe";
};

const recordGitSpawns = (): SpawnRecorder => {
  const originalSpawn = Bun.spawn;
  const calls: string[] = [];
  const wrapped = ((...args: Parameters<typeof Bun.spawn>) => {
    const command = args[0];
    if (isGitArgv(command)) calls.push(command.slice(1).join(" "));
    return originalSpawn(...args);
  }) as typeof Bun.spawn;
  Bun.spawn = wrapped;
  let restored = false;
  return {
    calls: () => [...calls],
    reset: () => {
      calls.length = 0;
    },
    restore: () => {
      if (restored) return;
      restored = true;
      Bun.spawn = originalSpawn;
    },
  };
};

const run = <A>(
  program: Effect.Effect<A, unknown, GitService.GitService>,
  withTestClock = false,
) => {
  const layered = program.pipe(Effect.provide(GitService.layer));
  return Effect.runPromise(
    withTestClock ? layered.pipe(Effect.provide(TestClock.layer())) : layered,
  );
};

describe("GitService subprocess reduction", () => {
  const makeRepo = (files?: Readonly<Record<string, string>>) => {
    const root = temp.make("scuttle-perf-git-");
    return makeTempGitRepo(root, "repo", files === undefined ? {} : { files });
  };

  test("coalesces 20 concurrent status calls into one git inspection", async () => {
    const repo = makeRepo();
    const recorder = recordGitSpawns();
    try {
      const statuses = await run(
        Effect.gen(function* () {
          const git = yield* GitService.GitService;
          return yield* Effect.all(
            Array.from({ length: 20 }, () => git.status(repo, NO_HOSTS)),
            { concurrency: "unbounded" },
          );
        }),
      );
      const calls = recorder.calls();
      expect(statuses).toHaveLength(20);
      expect(statuses.every((status) => status.kind === "repo" && status.branch === "main")).toBe(
        true,
      );
      expect(calls.filter((call) => /\bstatus\b/.test(call)).length).toBe(1);
      expect(calls.filter((call) => /\bdiff\b/.test(call)).length).toBe(0);
      expect(calls.length).toBeLessThanOrEqual(4);
    } finally {
      recorder.restore();
    }
  });

  test("caches status briefly while keeping root and remote metadata longer", async () => {
    const repo = makeRepo();
    const recorder = recordGitSpawns();
    try {
      const snapshots = await run(
        Effect.gen(function* () {
          const git = yield* GitService.GitService;
          const counts: number[] = [];
          const status = () => git.status(repo, NO_HOSTS);
          yield* status();
          counts.push(recorder.calls().length);
          yield* status();
          counts.push(recorder.calls().length);
          yield* TestClock.adjust("2 seconds");
          yield* status();
          counts.push(recorder.calls().length);
          yield* TestClock.adjust("16 seconds");
          yield* status();
          counts.push(recorder.calls().length);
          const secondBatchStart = recorder.calls().length;
          yield* TestClock.adjust("16 seconds");
          yield* status();
          const thirdBatch = recorder.calls().slice(secondBatchStart);
          return { counts, thirdBatch };
        }),
        true,
      );
      const calls = recorder.calls();
      expect(snapshots.counts[0]).toBe(3);
      expect(snapshots.counts[1]).toBe(3);
      expect(snapshots.counts[2]).toBe(4);
      expect(snapshots.counts[3]).toBe(6);
      expect(snapshots.thirdBatch.length).toBe(3);
      expect(calls.filter((call) => /\bconfig\b/.test(call)).length).toBe(3);
      expect(calls.filter((call) => call.includes("rev-parse --show-toplevel")).length).toBe(2);
    } finally {
      recorder.restore();
    }
  });

  test("skips unstaged and staged numstat subprocesses when that side is clean", async () => {
    const repo = makeRepo({ "README.md": "# one\n" });
    const recorder = recordGitSpawns();
    try {
      const result = await run(
        Effect.gen(function* () {
          const git = yield* GitService.GitService;
          const summaries: Array<number> = [];
          const check = (label: string) => {
            recorder.reset();
            return Effect.gen(function* () {
              yield* git.invalidateBranches;
              const status = yield* git.status(repo, NO_HOSTS);
              if (status.kind !== "repo") throw new Error("expected repo status");
              summaries.push(status.summary.additions);
              return { label, calls: recorder.calls() };
            });
          };

          const clean = yield* check("clean");
          NodeFS.writeFileSync(NodePath.join(repo, "README.md"), "# one\ntwo\n");
          const unstaged = yield* check("unstaged");
          gitSync(repo, "add", "README.md");
          const staged = yield* check("staged");
          NodeFS.writeFileSync(NodePath.join(repo, "README.md"), "# one\ntwo\nthree\n");
          const both = yield* check("both");
          return { clean, unstaged, staged, both, summaries };
        }),
      );

      expect(result.clean.calls.some((call) => call.includes("--numstat"))).toBe(false);
      expect(
        result.unstaged.calls.some(
          (call) =>
            /\bdiff\b/.test(call) && call.includes("--numstat") && !call.includes("--cached"),
        ),
      ).toBe(true);
      expect(result.unstaged.calls.some((call) => call.includes("--cached"))).toBe(false);
      expect(result.staged.calls.some((call) => call.includes("--cached"))).toBe(true);
      expect(
        result.staged.calls.some(
          (call) =>
            /\bdiff\b/.test(call) && !call.includes("--cached") && call.includes("--numstat"),
        ),
      ).toBe(false);
      expect(result.both.calls.filter((call) => call.includes("--numstat")).length).toBe(2);
      expect(result.summaries).toEqual([0, 1, 1, 2]);
    } finally {
      recorder.restore();
    }
  });

  test("drops cached status and branch data on mutations and explicit invalidation", async () => {
    const repo = makeRepo({ "README.md": "# one\n" });
    const recorder = recordGitSpawns();
    try {
      const outcome = await run(
        Effect.gen(function* () {
          const git = yield* GitService.GitService;
          const before = yield* git.status(repo, NO_HOSTS);
          const initialBranches = yield* git.listBranches(repo);
          NodeFS.writeFileSync(NodePath.join(repo, "README.md"), "# one\ntwo\n");
          yield* git.invalidateBranches;
          const dirty = yield* git.status(repo, NO_HOSTS);
          yield* git.commit(repo, { message: "Add second line" });
          const afterCommit = yield* git.status(repo, NO_HOSTS);
          yield* git.checkout(repo, { branch: "feature/perf", create: true });
          const afterCheckout = yield* git.status(repo, NO_HOSTS);
          gitSync(repo, "branch", "external-branch");
          yield* git.invalidateBranches;
          const branches = yield* git.listBranches(repo);
          return {
            beforeKind: before.kind,
            initialBranches: initialBranches.map((branch) => branch.name),
            dirtySummary: dirty.kind === "repo" ? dirty.summary : null,
            afterCommitSummary: afterCommit.kind === "repo" ? afterCommit.summary : null,
            afterCheckoutBranch: afterCheckout.kind === "repo" ? afterCheckout.branch : null,
            branches: branches.map((branch) => branch.name),
          };
        }),
      );

      expect(outcome.beforeKind).toBe("repo");
      expect(outcome.initialBranches).toEqual(["main"]);
      expect(outcome.dirtySummary?.changed).toBe(1);
      expect(outcome.afterCommitSummary?.changed).toBe(0);
      expect(outcome.afterCheckoutBranch).toBe("feature/perf");
      expect(outcome.branches).toContain("external-branch");
      expect(recorder.calls().some((call) => call.includes("commit"))).toBe(true);
    } finally {
      recorder.restore();
    }
  }, 30_000);

  test("bounds concurrent subprocess work with a concurrency gate", async () => {
    const gate = makeSubprocessGate(2);
    let active = 0;
    let maxActive = 0;
    const task = Effect.promise(async () => {
      active += 1;
      if (active > maxActive) maxActive = active;
      await Bun.sleep(10);
      active -= 1;
    });
    await Effect.runPromise(
      Effect.all(
        Array.from({ length: 8 }, () => gate.run(task)),
        { concurrency: "unbounded" },
      ),
    );
    expect(maxActive).toBe(2);
    expect(active).toBe(0);
  });
});
