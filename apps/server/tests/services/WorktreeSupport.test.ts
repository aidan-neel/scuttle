import { afterAll, beforeAll, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { ServerPushEvent } from "@scuttle/contracts";
import { type ProjectId, ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import * as ThreadWorktreeService from "../../src/services/ThreadWorktreeService.ts";
import * as WorktreeService from "../../src/services/WorktreeService.ts";
import { trimSetupOutput } from "../../src/services/worktree/gitWorktree.ts";
import { gitSync, makeRepoWithLocalOrigin, makeTempGitRepo } from "../support/gitRepo.ts";
import { removeDir } from "../support/removeDir.ts";

const MODEL = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude" as const,
  model: "claude-sonnet-4-5",
};

type AppLayer = ReturnType<typeof makeAppLayer>;
type AppServices = Layer.Success<AppLayer>;

const exists = (...parts: string[]) => NodeFS.existsSync(NodePath.join(...parts));
const worktreeCount = (repo: string) =>
  gitSync(repo, "worktree", "list", "--porcelain")
    .split("\n")
    .filter((line) => line.startsWith("worktree ")).length;

const SETUP = "echo ready > .setup-ran && echo setup-done && echo setup-warn >&2 && echo after";

describe("trimSetupOutput", () => {
  it("keeps the first and last lines of long setup output and marks the omitted middle", () => {
    const lines = Array.from({ length: 300 }, (_, n) => `line ${n}`);
    const trimmed = trimSetupOutput(lines.join("\n")).split("\n");
    expect(trimmed[0]).toBe("line 0");
    expect(trimmed[40]).toBe("… 180 lines omitted …");
    expect(trimmed.at(-1)).toBe("line 299");
    expect(trimmed).toHaveLength(121);
  });
});

describe("worktree support", () => {
  let root = "";
  let runtime: ManagedRuntime.ManagedRuntime<AppServices, Layer.Error<AppLayer>>;
  const run = <A, E>(effect: Effect.Effect<A, E, AppServices>) => runtime.runPromise(effect);
  const createProject = (path: string) =>
    Effect.flatMap(ProjectService.ProjectService, (projects) => projects.create({ path }));
  const idleThread = (projectId: ProjectId, runtimeKind: "local" | "worktree", title: string) =>
    Effect.flatMap(ThreadService.ThreadService, (threads) =>
      threads.createIdle({
        projectId,
        title,
        runtime: runtimeKind,
        branch: "main",
        modelSelection: MODEL,
        setupWorktree: runtimeKind === "worktree",
      }),
    );

  beforeAll(() => {
    root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-wt-")));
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

  it("defaults settings to the configured root, the scuttle/ prefix, and start-from-origin", async () => {
    const settings = await run(
      Effect.flatMap(WorktreeService.WorktreeService, (worktrees) => worktrees.getSettings()),
    );
    expect(settings).toEqual({
      worktreeRoot: NodePath.join(root, "worktrees"),
      branchPrefix: "scuttle/",
      startFromOrigin: true,
    });
  });

  it("fetches origin and starts a new worktree from origin/<base> without tracking it", async () => {
    const { repo, pushUpstreamCommit } = makeRepoWithLocalOrigin(root, "fetchy");
    pushUpstreamCommit("remote-only.txt");
    const thread = await run(
      Effect.flatMap(createProject(repo), (p) => idleThread(p.id, "worktree", "Fetch me")),
    );
    const path = thread.worktreePath!;
    expect(path.startsWith(NodePath.join(root, "worktrees", "fetchy"))).toBe(true);
    expect(thread.branch.startsWith("scuttle/fetch-me-")).toBe(true);
    expect(thread.cwd).toBe(path);
    expect(exists(path, "remote-only.txt")).toBe(true);
    expect(exists(repo, "remote-only.txt")).toBe(false);
    const upstream = Bun.spawnSync(["git", "rev-parse", "--abbrev-ref", "@{upstream}"], {
      cwd: path,
      stderr: "pipe",
    });
    expect(upstream.exitCode).not.toBe(0);
  });

  it("keeps working when origin is unreachable, has no origin, or start-from-origin is off", async () => {
    const offline = makeRepoWithLocalOrigin(root, "offline");
    gitSync(offline.repo, "remote", "set-url", "origin", NodePath.join(root, "missing.git"));
    const noRemote = makeTempGitRepo(root, "no-remote");
    const skip = makeRepoWithLocalOrigin(root, "skip");
    skip.pushUpstreamCommit("upstream.txt");

    const [offlineWt, noRemoteWt, skipWt] = await run(
      Effect.gen(function* () {
        const worktrees = yield* WorktreeService.WorktreeService;
        const provision = (path: string, startFromOrigin?: boolean) =>
          Effect.flatMap(createProject(path), (project) =>
            worktrees.provision({
              project,
              baseBranch: "main",
              titleHint: "fallback",
              threadId: crypto.randomUUID(),
              startFromOrigin,
            }),
          );
        return [
          yield* provision(offline.repo),
          yield* provision(noRemote),
          yield* provision(skip.repo, false),
        ] as const;
      }),
    );
    expect(exists(offlineWt.worktreePath, "README.md")).toBe(true);
    expect(noRemoteWt.startedFromOrigin).toBe(false);
    expect(exists(noRemoteWt.worktreePath, "README.md")).toBe(true);
    expect(skipWt.startedFromOrigin).toBe(false);
    expect(exists(skipWt.worktreePath, "upstream.txt")).toBe(false);
    expect(gitSync(skip.repo, "rev-parse", "origin/main")).toBe(
      gitSync(skip.repo, "rev-parse", "main"),
    );
  });

  it("attaches a thread to an existing worktree without creating one, and keeps it on delete", async () => {
    const repo = makeTempGitRepo(root, "attach");
    const manual = NodePath.join(root, "manual-wt");
    gitSync(repo, "worktree", "add", "-q", "-b", "feature/manual", manual);
    NodeFS.writeFileSync(NodePath.join(manual, "wip.txt"), "keep me\n");
    const spy = spyOn(claudeAdapter, "runTurn").mockImplementation(async () => ({
      finalText: "Done",
    }));
    try {
      const { attached, mainError, strayError, viaUpdate } = await run(
        Effect.gen(function* () {
          const threads = yield* ThreadService.ThreadService;
          const project = yield* createProject(repo);
          const base = {
            projectId: project.id,
            prompt: "hi",
            runtime: "worktree" as const,
            branch: "main",
            modelSelection: MODEL,
          };
          const attached = yield* threads.create({ ...base, worktreePath: manual });
          const mainError = yield* Effect.flip(threads.create({ ...base, worktreePath: repo }));
          const strayError = yield* Effect.flip(
            threads.create({ ...base, worktreePath: NodePath.join(root, "nowhere") }),
          );
          const local = yield* idleThread(project.id, "local", "Move me");
          const viaUpdate = yield* threads.update(local.id, {
            runtime: "worktree",
            worktreePath: manual,
          });
          yield* threads.remove(attached.thread.id);
          yield* threads.remove(viaUpdate.id);
          return { attached: attached.thread, mainError, strayError, viaUpdate };
        }),
      );
      expect(attached.cwd).toBe(manual);
      expect(attached.worktreePath).toBe(manual);
      expect(attached.branch).toBe("feature/manual");
      expect(mainError.message).toContain("main checkout");
      expect(strayError.message).toContain("not a registered Git worktree");
      expect(viaUpdate.cwd).toBe(manual);
      expect(viaUpdate.branch).toBe("feature/manual");
      expect(worktreeCount(repo)).toBe(2);
      expect(NodeFS.readFileSync(NodePath.join(manual, "wip.txt"), "utf8")).toBe("keep me\n");
    } finally {
      spy.mockRestore();
    }
  });

  it("runs the project setup script only in brand-new worktrees", async () => {
    const repo = makeTempGitRepo(root, "setup");
    const manual = NodePath.join(root, "setup-manual");
    gitSync(repo, "worktree", "add", "-q", "-b", "feature/setup", manual);
    const { ran, skipped } = await run(
      Effect.gen(function* () {
        const projects = yield* ProjectService.ProjectService;
        const worktrees = yield* WorktreeService.WorktreeService;
        const created = yield* createProject(repo);
        const project = yield* projects.update(created.id, {
          worktreeSetupScript: SETUP,
        });
        expect(project.worktreeSetupScript).toBe(SETUP);
        const provision = (runSetupScript: boolean) =>
          worktrees.provision({
            project,
            baseBranch: "main",
            titleHint: "setup",
            threadId: crypto.randomUUID(),
            runSetupScript,
          });
        yield* worktrees.resolveAttached(project, manual);
        return { ran: yield* provision(true), skipped: yield* provision(false) };
      }),
    );
    expect(exists(ran.worktreePath, ".setup-ran")).toBe(true);
    expect(ran.setup).toMatchObject({ script: SETUP, exitCode: 0, timedOut: false });
    expect(ran.setup?.output).toBe("setup-done\nsetup-warn\nafter");
    expect(exists(skipped.worktreePath, ".setup-ran")).toBe(false);
    expect(skipped.setup).toBeUndefined();
    expect(exists(manual, ".setup-ran")).toBe(false);
  });

  it("hands a local thread off into a new worktree with its changes and leaves other stashes alone", async () => {
    const repo = makeTempGitRepo(root, "handoff");
    NodeFS.writeFileSync(NodePath.join(repo, "README.md"), "stashed by the user\n");
    gitSync(repo, "stash", "push", "-q", "-m", "user stash");
    const userStash = gitSync(repo, "rev-parse", "refs/stash");
    NodeFS.writeFileSync(NodePath.join(repo, "README.md"), "edited locally\n");
    NodeFS.writeFileSync(NodePath.join(repo, "new-file.txt"), "untracked\n");
    const events: ServerPushEvent[] = [];
    const { result, before } = await run(
      Effect.gen(function* () {
        const unsub = (yield* EventBus.EventBus).subscribe((e) => events.push(e));
        const project = yield* createProject(repo);
        const projects = yield* ProjectService.ProjectService;
        yield* projects.update(project.id, { worktreeSetupScript: "echo handed-off" });
        const before = yield* idleThread(project.id, "local", "Hand me off");
        const { db } = yield* Sqlite.SqliteDatabase;
        db.prepare("UPDATE threads SET provider_session_id = 'sess-old' WHERE id = ?").run(
          before.id,
        );
        const handoffs = yield* ThreadWorktreeService.ThreadWorktreeService;
        const result = yield* handoffs.handoff(before.id, { branch: "feature/handoff" });
        const again = yield* Effect.flip(handoffs.handoff(before.id, {}));
        expect(again.message).toContain("already in worktree");
        const status = yield* handoffs.status(before.id);
        expect(status).toEqual({
          attached: true,
          path: result.worktreePath,
          exists: true,
          branch: "feature/handoff",
          projectRoot: repo,
          startFromOriginDefault: true,
          dirty: true,
          ownedByThread: true,
          changedFileCount: 2,
          changedFiles: ["README.md", "new-file.txt"],
          cwd: result.worktreePath,
          movesAtNextTurn: false,
          restorable: false,
          slot: expect.objectContaining({ path: result.worktreePath, rootPath: repo }),
        });
        unsub();
        return { result, before };
      }),
    );
    const path = result.worktreePath;
    expect(result.branch).toBe("feature/handoff");
    expect(result.startedFromOrigin).toBe(false);
    expect(result.setup).toMatchObject({ exitCode: 0, output: "handed-off" });
    expect(result).toMatchObject({ carriedChanges: true, movesAtNextTurn: false });
    expect(result.thread.runtime).toBe("worktree");
    expect(result.thread.cwd).toBe(path);
    expect(result.thread.worktreePath).toBe(path);
    expect(result.thread.providerSessionId).toBeUndefined();
    expect(before.cwd).toBe(repo);
    expect(NodeFS.readFileSync(NodePath.join(path, "README.md"), "utf8")).toBe("edited locally\n");
    expect(exists(path, "new-file.txt")).toBe(true);
    expect(gitSync(repo, "status", "--porcelain")).toBe("");
    expect(gitSync(repo, "stash", "list", "--format=%H")).toBe(userStash);
    expect(
      events.some(
        (e) => e.kind === "thread.upserted" && e.thread.id === before.id && e.thread.cwd === path,
      ),
    ).toBe(true);
  });

  it("lists worktrees and refuses to remove the main checkout, dirty, or in-use worktrees", async () => {
    const repo = makeTempGitRepo(root, "removal");
    const clean = NodePath.join(root, "removal-clean");
    const dirty = NodePath.join(root, "removal-dirty");
    gitSync(repo, "worktree", "add", "-q", "-b", "feature/clean", clean);
    gitSync(repo, "worktree", "add", "-q", "-b", "feature/dirty", dirty);
    NodeFS.writeFileSync(NodePath.join(dirty, "scratch.txt"), "wip\n");
    const outcome = await run(
      Effect.gen(function* () {
        const worktrees = yield* WorktreeService.WorktreeService;
        const threads = yield* ThreadService.ThreadService;
        const project = yield* createProject(repo);
        const listed = yield* worktrees.listProjectWorktrees(project.id);
        const remove = (path: string, force?: boolean) =>
          Effect.flip(
            worktrees.removeProjectWorktree(project.id, {
              path,
              ...(force !== undefined ? { force } : {}),
            }),
          );
        const mainError = yield* remove(repo);
        const dirtyError = yield* remove(dirty);
        const user = yield* idleThread(project.id, "local", "Uses clean");
        yield* threads.update(user.id, { runtime: "worktree", worktreePath: clean });
        const inUseError = yield* remove(clean);
        yield* threads.remove(user.id);
        yield* worktrees.removeProjectWorktree(project.id, { path: clean });
        yield* worktrees.removeProjectWorktree(project.id, { path: dirty, force: true });
        const unknownError = yield* remove(NodePath.join(root, "nope"));
        return { listed, mainError, dirtyError, inUseError, unknownError };
      }),
    );
    expect(outcome.listed.map((wt) => [wt.branch, wt.isMain, wt.isDirty])).toEqual([
      ["main", true, false],
      ["feature/clean", false, false],
      ["feature/dirty", false, true],
    ]);
    expect(outcome.mainError.message).toContain("main checkout");
    expect(outcome.dirtyError.reason).toBe("conflict");
    expect(outcome.dirtyError.message).toContain("uncommitted changes");
    expect(outcome.inUseError.message).toContain('"Uses clean"');
    expect(outcome.unknownError.reason).toBe("not-found");
    expect(NodeFS.existsSync(clean)).toBe(false);
    expect(NodeFS.existsSync(dirty)).toBe(false);
    expect(worktreeCount(repo)).toBe(1);
  });
});
