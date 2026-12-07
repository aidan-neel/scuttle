import { afterAll, afterEach, beforeAll, describe, expect, it, spyOn } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { makeAppLayer } from "../../src/server.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import * as ThreadWorktreeService from "../../src/services/ThreadWorktreeService.ts";
import { gitSync, makeTempGitRepo } from "../support/gitRepo.ts";

type AppLayer = ReturnType<typeof makeAppLayer>;
type AppServices = Layer.Success<AppLayer>;

const MODEL = {
  providerId: ProviderId.make("claude"),
  providerKind: "claude" as const,
  model: "claude-sonnet-4-5",
};

describe("missing thread worktree", () => {
  let root = "";
  let runtime: ManagedRuntime.ManagedRuntime<AppServices, Layer.Error<AppLayer>>;
  let claudeSpy: ReturnType<typeof spyOn<typeof claudeAdapter, "runTurn">>;
  const run = <A, E>(effect: Effect.Effect<A, E, AppServices>) => runtime.runPromise(effect);

  const worktreeThread = (name: string) =>
    Effect.gen(function* () {
      const repo = makeTempGitRepo(root, name);
      const project = yield* (yield* ProjectService.ProjectService).create({ path: repo });
      const thread = yield* (yield* ThreadService.ThreadService).createIdle({
        projectId: project.id,
        title: name,
        runtime: "worktree",
        branch: "main",
        modelSelection: MODEL,
        setupWorktree: true,
      });
      return { repo, thread, path: thread.worktreePath ?? "" };
    });

  beforeAll(() => {
    root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-mwt-")));
    runtime = ManagedRuntime.make(
      makeAppLayer({
        dbPath: ":memory:",
        dataDir: root,
        worktreeRoot: NodePath.join(root, "worktrees"),
        seedCwdProject: false,
      }),
    );
    claudeSpy = spyOn(claudeAdapter, "runTurn").mockImplementation(async () => ({
      finalText: "Done",
    }));
  });

  afterEach(() => claudeSpy.mockClear());

  afterAll(async () => {
    claudeSpy.mockRestore();
    await runtime.dispose();
    NodeFS.rmSync(root, { recursive: true, force: true });
  });

  it("reports an existing worktree as attached and present", async () => {
    const status = await run(
      Effect.gen(function* () {
        const { thread } = yield* worktreeThread("present");
        return yield* (yield* ThreadWorktreeService.ThreadWorktreeService).status(thread.id);
      }),
    );

    expect(status).toMatchObject({ attached: true, exists: true, dirty: false });
  });

  it("reports a deleted worktree as attached but missing, with no changes and no move", async () => {
    const { path, status } = await run(
      Effect.gen(function* () {
        const { thread, path } = yield* worktreeThread("deleted");
        NodeFS.rmSync(path, { recursive: true, force: true });
        const status = yield* (yield* ThreadWorktreeService.ThreadWorktreeService).status(
          thread.id,
        );
        return { path, status };
      }),
    );

    expect(status).toMatchObject({
      attached: true,
      path,
      exists: false,
      dirty: false,
      changedFileCount: 0,
      movesAtNextTurn: false,
      restorable: true,
    });
  });

  it("refuses to send to a deleted worktree with a message that names the recovery", async () => {
    const error = await run(
      Effect.gen(function* () {
        const { thread, path } = yield* worktreeThread("send-missing");
        NodeFS.rmSync(path, { recursive: true, force: true });
        const threads = yield* ThreadService.ThreadService;
        return yield* Effect.flip(threads.sendTurn(thread.id, { prompt: "Hello" }));
      }),
    );

    expect(error.message).toContain("worktree no longer exists");
    expect(error.message).toContain("switch it to local");
    expect(claudeSpy).not.toHaveBeenCalled();
  });

  it("moves a thread whose worktree was deleted into a new worktree, keeping the old branch's commits", async () => {
    const { repo, oldBranch, oldPath, result, status } = await run(
      Effect.gen(function* () {
        const { repo, thread, path } = yield* worktreeThread("recover");
        NodeFS.writeFileSync(NodePath.join(path, "work.txt"), "agent work\n");
        gitSync(path, "add", ".");
        gitSync(path, "commit", "-qm", "agent work");
        NodeFS.rmSync(path, { recursive: true, force: true });
        const handoffs = yield* ThreadWorktreeService.ThreadWorktreeService;
        const result = yield* handoffs.handoff(thread.id, { startFromOrigin: false });
        const status = yield* handoffs.status(thread.id);
        return { repo, oldBranch: thread.branch, oldPath: path, result, status };
      }),
    );

    expect(result.worktreePath).not.toBe(oldPath);
    expect(result.branch).not.toBe(oldBranch);
    expect(result.carriedChanges).toBe(false);
    expect(NodeFS.readFileSync(NodePath.join(result.worktreePath, "work.txt"), "utf8")).toBe(
      "agent work\n",
    );
    expect(status).toMatchObject({ attached: true, path: result.worktreePath, exists: true });
    expect(gitSync(repo, "worktree", "list", "--porcelain").split("\n")).not.toContain(
      `worktree ${oldPath}`,
    );
  });

  it("recreates a deleted worktree on its old branch at the same place when asked to restore", async () => {
    const { repo, oldBranch, oldPath, result, status } = await run(
      Effect.gen(function* () {
        const { repo, thread, path } = yield* worktreeThread("restore");
        NodeFS.writeFileSync(NodePath.join(path, "work.txt"), "agent work\n");
        gitSync(path, "add", ".");
        gitSync(path, "commit", "-qm", "agent work");
        NodeFS.rmSync(path, { recursive: true, force: true });
        const handoffs = yield* ThreadWorktreeService.ThreadWorktreeService;
        const result = yield* handoffs.handoff(thread.id, { restore: true });
        const status = yield* handoffs.status(thread.id);
        return { repo, oldBranch: thread.branch, oldPath: path, result, status };
      }),
    );

    expect(result.worktreePath).toBe(oldPath);
    expect(result.branch).toBe(oldBranch);
    expect(result.carriedChanges).toBe(false);
    expect(NodeFS.readFileSync(NodePath.join(result.worktreePath, "work.txt"), "utf8")).toBe(
      "agent work\n",
    );
    expect(status).toMatchObject({
      attached: true,
      path: result.worktreePath,
      exists: true,
      restorable: false,
    });
    expect(gitSync(repo, "worktree", "list", "--porcelain").split("\n")).toContain(
      `branch refs/heads/${oldBranch}`,
    );
  });

  it("recreates a deleted worktree whose branch never got a commit at the same place", async () => {
    const { oldBranch, oldPath, result } = await run(
      Effect.gen(function* () {
        const { thread, path } = yield* worktreeThread("untouched");
        NodeFS.rmSync(path, { recursive: true, force: true });
        const handoffs = yield* ThreadWorktreeService.ThreadWorktreeService;
        const result = yield* handoffs.handoff(thread.id, { startFromOrigin: false });
        return { oldBranch: thread.branch, oldPath: path, result };
      }),
    );

    expect(result.worktreePath).toBe(oldPath);
    expect(result.branch).toBe(oldBranch);
    expect(NodeFS.existsSync(result.worktreePath)).toBe(true);
  });
});
