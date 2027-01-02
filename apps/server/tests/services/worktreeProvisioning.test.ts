import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { ProviderId, type ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import type * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { makeAppLayer } from "../../src/server.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import * as ThreadWorktreeService from "../../src/services/ThreadWorktreeService.ts";
import * as WorktreeService from "../../src/services/WorktreeService.ts";
import { removeWorktree } from "../../src/services/worktree/gitWorktree.ts";
import { setupConcurrency, worktreeSetupGate } from "../../src/services/worktree/setupGate.ts";
import { findBranchConflict, pickFreeName } from "../../src/services/worktree/worktreeNames.ts";
import { gitSync, makeTempGitRepo } from "../support/gitRepo.ts";
import { removeDir } from "../support/removeDir.ts";

type AppLayer = ReturnType<typeof makeAppLayer>;
type AppServices = Layer.Success<AppLayer>;

const MODEL = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude" as const,
  model: "claude-sonnet-4-5",
};

const worktreeLines = (repo: string) =>
  gitSync(repo, "worktree", "list", "--porcelain")
    .split("\n")
    .filter((line) => line.startsWith("worktree "));

const branches = (repo: string) =>
  gitSync(repo, "for-each-ref", "--format=%(refname:lstrip=2)", "refs/heads/").split("\n");

describe("branch name conflicts", () => {
  it("finds an exact, ancestor, or descendant branch, ignoring case", () => {
    const existing = ["main", "scuttle", "feat/a/deep"];
    expect(findBranchConflict(existing, "Main")).toBe("main");
    expect(findBranchConflict(existing, "scuttle/new-thing")).toBe("scuttle");
    expect(findBranchConflict(existing, "feat/a")).toBe("feat/a/deep");
    expect(findBranchConflict(existing, "feat/b")).toBeNull();
    expect(findBranchConflict(existing, "mainline")).toBeNull();
  });

  it("flattens a generated name whose prefix is taken by a plain branch", () => {
    const picked = pickFreeName({
      root: "/repos/app",
      settings: {
        worktreeRoot: "/nowhere/worktrees",
        branchPrefix: "scuttle/",
        startFromOrigin: true,
      },
      leaf: "fix-abc123",
      requestedBranch: undefined,
      localBranches: ["main", "scuttle"],
    });
    expect(picked).toEqual({
      branch: "scuttle-fix-abc123",
      worktreePath: NodePath.join("/nowhere/worktrees/app/fix-abc123"),
    });
  });

  it("moves to the next numbered name when the generated branch itself exists", () => {
    const picked = pickFreeName({
      root: "/repos/app",
      settings: {
        worktreeRoot: "/nowhere/worktrees",
        branchPrefix: "scuttle/",
        startFromOrigin: true,
      },
      leaf: "fix-abc123",
      requestedBranch: undefined,
      localBranches: ["scuttle/fix-abc123"],
    });
    expect(picked).toEqual({
      branch: "scuttle/fix-abc123-2",
      worktreePath: NodePath.join("/nowhere/worktrees/app/fix-abc123-2"),
    });
  });
});

it("sets up one worktree at a time on Windows and two elsewhere", () => {
  expect(setupConcurrency("win32")).toBe(1);
  expect(setupConcurrency("darwin")).toBe(2);
  expect(setupConcurrency("linux")).toBe(2);
});

describe("worktree provisioning", () => {
  let root = "";
  let runtime: ManagedRuntime.ManagedRuntime<AppServices, Layer.Error<AppLayer>>;
  const run = <A, E>(effect: Effect.Effect<A, E, AppServices>) => runtime.runPromise(effect);
  const projectFor = (path: string, worktreeSetupScript?: string) =>
    Effect.gen(function* () {
      const projects = yield* ProjectService.ProjectService;
      const project = yield* projects.create({ path });
      return worktreeSetupScript === undefined
        ? project
        : yield* projects.update(project.id, { worktreeSetupScript });
    });
  const provision = (
    path: string,
    options: { readonly branch?: string; readonly baseRef?: string; readonly script?: string } = {},
  ) =>
    Effect.gen(function* () {
      const project = yield* projectFor(path, options.script);
      const worktrees = yield* WorktreeService.WorktreeService;
      return yield* worktrees.provision({
        project,
        baseBranch: "main",
        titleHint: "probe",
        threadId: crypto.randomUUID(),
        branch: options.branch,
        baseRef: options.baseRef,
        startFromOrigin: false,
      });
    });
  const failure = (path: string, options: Parameters<typeof provision>[1]) =>
    run(Effect.flip(provision(path, options)));

  beforeAll(() => {
    root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-wtp-")));
    runtime = ManagedRuntime.make(
      makeAppLayer({
        dbPath: ":memory:",
        dataDir: root,
        worktreeRoot: NodePath.join(root, "worktrees"),
        seedCwdProject: false,
      }),
    );
  });

  afterAll(async () => {
    await runtime.dispose();
    removeDir(root);
  });

  it("refuses a requested branch that exists, naming the worktree that has it", async () => {
    const repo = makeTempGitRepo(root, "taken");
    const elsewhere = NodePath.join(root, "taken-elsewhere");
    gitSync(repo, "worktree", "add", "-q", "-b", "feature", elsewhere);

    const error = await failure(repo, { branch: "feature" });

    expect(error).toMatchObject({ reason: "conflict" });
    expect(error.message).toContain(`checked out at ${elsewhere}`);
    expect(worktreeLines(repo)).toHaveLength(2);
  });

  it("refuses a requested branch nested under an existing branch", async () => {
    const repo = makeTempGitRepo(root, "nested");
    gitSync(repo, "branch", "feature");

    const error = await failure(repo, { branch: "feature/child" });

    expect(error.message).toContain('because branch "feature" exists');
    expect(branches(repo)).toEqual(["feature", "main"]);
  });

  it("names a generated branch scuttle-... when a plain scuttle branch exists", async () => {
    const repo = makeTempGitRepo(root, "prefixed");
    gitSync(repo, "branch", "scuttle");

    const created = await run(provision(repo));

    expect(created.branch.startsWith("scuttle-probe-")).toBe(true);
    expect(NodeFS.existsSync(created.worktreePath)).toBe(true);
  });

  it("rejects an unknown base ref before creating anything", async () => {
    const repo = makeTempGitRepo(root, "bad-base");

    const error = await failure(repo, { baseRef: "no-such-ref" });

    expect(error).toMatchObject({ reason: "invalid" });
    expect(error.message).toContain('Base ref "no-such-ref" was not found');
    expect(worktreeLines(repo)).toHaveLength(1);
    expect(branches(repo)).toEqual(["main"]);
  });

  it("runs the setup script with the project root and worktree path in its environment", async () => {
    const repo = makeTempGitRepo(root, "setup-env");
    const script = 'printf "%s|%s" "$SCUTTLE_PROJECT_ROOT" "$SCUTTLE_WORKTREE_PATH" > .env-seen';

    const created = await run(provision(repo, { script }));

    expect(NodeFS.readFileSync(NodePath.join(created.worktreePath, ".env-seen"), "utf8")).toBe(
      `${repo}|${created.worktreePath}`,
    );
  });

  it("never runs more setup scripts at once than the gate allows", async () => {
    const running = NodePath.join(root, "running");
    NodeFS.mkdirSync(running);
    const peaks = NodePath.join(root, "peaks");
    const script = `touch "${running}/$$"; ls "${running}" | wc -l >> "${peaks}"; sleep 0.3; rm "${running}/$$"`;
    const repos = ["busy-a", "busy-b", "busy-c"].map((name) => makeTempGitRepo(root, name));

    await run(
      Effect.forEach(repos, (repo) => provision(repo, { script: script.replaceAll("\\", "/") }), {
        concurrency: "unbounded",
      }),
    );

    const counts = NodeFS.readFileSync(peaks, "utf8").trim().split(/\s+/).map(Number);
    expect(counts).toHaveLength(repos.length);
    expect(Math.max(...counts)).toBeLessThanOrEqual(worktreeSetupGate.limit);
  }, 20_000);

  it("removes the worktree and its new branch when setup is cancelled", async () => {
    const repo = makeTempGitRepo(root, "cancelled");
    const marker = NodePath.join(root, "cancelled-setup-started");
    const script = `touch '${marker.replaceAll("\\", "/")}'; sleep 30`;

    await run(
      Effect.gen(function* () {
        const fiber = yield* Effect.forkChild(provision(repo, { script }));
        while (!NodeFS.existsSync(marker)) yield* Effect.sleep("20 millis");
        yield* Fiber.interrupt(fiber);
      }),
    );

    expect(worktreeLines(repo)).toHaveLength(1);
    expect(branches(repo)).toEqual(["main"]);
    expect(NodeFS.readdirSync(NodePath.join(root, "worktrees"))).not.toContain("cancelled");
  });

  it("treats removing a worktree that is already gone as done", async () => {
    const repo = makeTempGitRepo(root, "gone");
    const path = NodePath.join(root, "gone-wt");
    gitSync(repo, "worktree", "add", "-q", "-b", "gone-branch", path);
    removeDir(path);
    gitSync(repo, "worktree", "prune");

    await Effect.runPromise(removeWorktree(repo, path, false));

    expect(worktreeLines(repo)).toHaveLength(1);
  });

  const missingWorktreeThread = (repo: string, attachPath?: string) =>
    Effect.gen(function* () {
      const project = yield* projectFor(repo);
      const thread = yield* (yield* ThreadService.ThreadService).createIdle({
        projectId: project.id,
        title: NodePath.basename(repo),
        runtime: "worktree",
        branch: "main",
        modelSelection: MODEL,
        ...(attachPath === undefined ? { setupWorktree: true } : { worktreePath: attachPath }),
      });
      removeDir(thread.worktreePath!);
      return thread;
    });
  const restoreFailure = (thread: { readonly id: ThreadId }) =>
    Effect.gen(function* () {
      const handoffs = yield* ThreadWorktreeService.ThreadWorktreeService;
      const status = yield* handoffs.status(thread.id);
      const error = yield* Effect.flip(handoffs.handoff(thread.id, { restore: true }));
      return { restorable: status.restorable, error };
    });

  it("refuses to restore a worktree whose branch another worktree now has", async () => {
    const repo = makeTempGitRepo(root, "claimed");
    const other = NodePath.join(root, "claimed-other");
    const { restorable, error } = await run(
      Effect.gen(function* () {
        const thread = yield* missingWorktreeThread(repo);
        gitSync(repo, "worktree", "prune");
        gitSync(repo, "worktree", "add", "-q", other, thread.branch);
        return yield* restoreFailure(thread);
      }),
    );

    expect(restorable).toBe(false);
    expect(error.message).toContain(`is checked out at ${other}`);
  });

  it("refuses to recreate a worktree that was attached from outside Scuttle", async () => {
    const repo = makeTempGitRepo(root, "external");
    const outside = NodePath.join(root, "external-wt");
    gitSync(repo, "worktree", "add", "-q", "-b", "external-branch", outside);

    const { restorable, error } = await run(
      Effect.flatMap(missingWorktreeThread(repo, outside), restoreFailure),
    );

    expect(restorable).toBe(false);
    expect(error.message).toContain("was attached from outside Scuttle");
    expect(NodeFS.existsSync(outside)).toBe(false);
  });

  it("refuses to restore a missing worktree that Git has locked", async () => {
    const repo = makeTempGitRepo(root, "locked");
    const { restorable, error } = await run(
      Effect.gen(function* () {
        const thread = yield* missingWorktreeThread(repo);
        gitSync(repo, "worktree", "lock", thread.worktreePath!);
        return yield* restoreFailure(thread);
      }),
    );

    expect(restorable).toBe(false);
    expect(error.message).toContain("is locked in Git");
  });

  it("rejects restore combined with a branch or a clean start", async () => {
    const repo = makeTempGitRepo(root, "restore-args");
    const error = await run(
      Effect.gen(function* () {
        const thread = yield* missingWorktreeThread(repo);
        const handoffs = yield* ThreadWorktreeService.ThreadWorktreeService;
        return yield* Effect.flip(handoffs.handoff(thread.id, { restore: true, branch: "x" }));
      }),
    );

    expect(error).toMatchObject({ reason: "invalid" });
  });
});
