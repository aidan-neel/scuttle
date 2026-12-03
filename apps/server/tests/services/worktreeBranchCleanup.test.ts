import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { makeAppLayer } from "../../src/server.ts";
import * as AgentService from "../../src/services/AgentService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { gitSync, makeRepoWithLocalOrigin, makeTempGitRepo } from "../support/gitRepo.ts";

type AppLayer = ReturnType<typeof makeAppLayer>;

describe("the branch of a deleted thread's worktree", () => {
  let root = "";
  let runtime: ManagedRuntime.ManagedRuntime<Layer.Success<AppLayer>, Layer.Error<AppLayer>>;

  beforeAll(() => {
    root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-br-")));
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
    NodeFS.rmSync(root, { recursive: true, force: true });
  });

  const deleteWorktreeThread = async (
    name: string,
    beforeDelete: (repo: string, worktree: string) => void,
    repo = makeTempGitRepo(root, name),
  ) => {
    const branches = await runtime.runPromise(
      Effect.gen(function* () {
        const agents = yield* AgentService.AgentService;
        const threads = yield* ThreadService.ThreadService;
        const projects = yield* ProjectService.ProjectService;
        const project = yield* projects.create({ path: repo, name });
        const agent = (yield* agents.list()).find((a) => a.projectId === project.id)!;
        const thread = yield* threads.createIdle({
          projectId: project.id,
          title: "Isolated",
          runtime: "worktree",
          branch: "main",
          modelSelection: agent.modelSelection,
          setupWorktree: true,
        });
        beforeDelete(repo, thread.worktreePath!);
        yield* threads.remove(thread.id);
        return { created: thread.branch, worktree: thread.worktreePath! };
      }),
    );
    expect(NodeFS.existsSync(branches.worktree)).toBe(false);
    return {
      created: branches.created,
      left: gitSync(repo, "for-each-ref", "--format=%(refname:short)", "refs/heads").split("\n"),
    };
  };

  it("is deleted when nothing was ever committed to it", async () => {
    const { left } = await deleteWorktreeThread("untouched", () => {});
    expect(left).toEqual(["main"]);
  });

  it("is deleted when untouched even if it started ahead of the local base branch", async () => {
    const { repo, pushUpstreamCommit } = makeRepoWithLocalOrigin(root, "ahead");
    pushUpstreamCommit("newer.txt");
    let startedAhead = false;
    const { left } = await deleteWorktreeThread(
      "ahead",
      (_repo, worktree) => {
        startedAhead = NodeFS.existsSync(NodePath.join(worktree, "newer.txt"));
      },
      repo,
    );
    expect(startedAhead).toBe(true);
    expect(left).toEqual(["main"]);
  });

  it("is kept when no other ref holds the commit it started from", async () => {
    const { created, left } = await deleteWorktreeThread("rewritten", (repo) => {
      gitSync(repo, "commit", "-q", "--amend", "-m", "rewritten");
    });
    expect(left).toContain(created);
  });

  it("is kept when it has commits, even ones already merged", async () => {
    const { created, left } = await deleteWorktreeThread("committed", (repo, worktree) => {
      gitSync(worktree, "commit", "-q", "--allow-empty", "-m", "work");
      gitSync(repo, "merge", "-q", "--ff-only", gitSync(worktree, "rev-parse", "HEAD"));
    });
    expect(left).toContain(created);
  });

  it("is kept when the worktree switched to another branch that someone else owns", async () => {
    const { created, left } = await deleteWorktreeThread("switched", (_repo, worktree) => {
      gitSync(worktree, "switch", "-q", "-c", "mine");
    });
    expect(left).toContain("mine");
    expect(left).not.toContain(created);
  });
});
