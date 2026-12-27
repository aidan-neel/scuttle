import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import * as Effect from "effect/Effect";
import * as AgentService from "../../src/services/AgentService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import { removeProjectCascade } from "../../src/services/projectRemoval.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import * as WorktreeService from "../../src/services/WorktreeService.ts";
import { gitSync, makeTempGitRepo } from "../support/gitRepo.ts";
import { useSharedApp } from "../support/sharedApp.ts";
import { waitUntil } from "../support/wait.ts";

const startedTurns = new Set<string>();

const waitForAbort = (input: HarnessTurnInput): Promise<HarnessTurnResult> => {
  startedTurns.add(input.cwd);
  return new Promise((resolve) =>
    input.signal.addEventListener("abort", () => resolve({ interrupted: true })),
  );
};

describe("removing a project with thread worktrees", () => {
  const app = useSharedApp("scuttle-prw-", { inMemoryDb: true, claudeTurn: waitForAbort });

  const removeProjectWithWorktree = async (
    name: string,
    options: { readonly prepare: (worktree: string) => void; readonly inFlight?: boolean },
  ) => {
    const repo = makeTempGitRepo(app.root(), name);
    const created = await app.run(
      Effect.gen(function* () {
        const agents = yield* AgentService.AgentService;
        const threads = yield* ThreadService.ThreadService;
        const project = yield* (yield* ProjectService.ProjectService).create({ path: repo, name });
        const agent = (yield* agents.list()).find((a) => a.projectId === project.id)!;
        const thread = yield* threads.createIdle({
          projectId: project.id,
          title: "Open thread",
          runtime: "worktree",
          branch: "main",
          modelSelection: agent.modelSelection,
          setupWorktree: true,
        });
        return { project, thread };
      }),
    );
    const worktree = created.thread.worktreePath!;
    options.prepare(worktree);
    if (options.inFlight === true) {
      await app.run(
        Effect.flatMap(ThreadService.ThreadService, (threads) =>
          threads.sendTurn(created.thread.id, { prompt: "Edit files directly" }),
        ),
      );
      await waitUntil(() => startedTurns.has(worktree));
    }

    await app.run(removeProjectCascade(created.project.id));

    const listed = gitSync(repo, "worktree", "list", "--porcelain");
    const branches = gitSync(repo, "for-each-ref", "--format=%(refname:short)", "refs/heads");
    return {
      worktree,
      projectFolder: NodePath.dirname(worktree),
      branch: created.thread.branch,
      registered: listed.split("\n").includes(`worktree ${worktree.replaceAll(NodePath.sep, "/")}`),
      branches: branches.split("\n"),
    };
  };

  it("removes a clean worktree, its branch, and the empty project folder", async () => {
    const result = await removeProjectWithWorktree("clean", { prepare: () => {} });

    expect(NodeFS.existsSync(result.worktree)).toBe(false);
    expect(result.registered).toBe(false);
    expect(result.branches).toEqual(["main"]);
    expect(NodeFS.existsSync(result.projectFolder)).toBe(false);
    expect(NodeFS.existsSync(NodePath.join(app.root(), "worktrees"))).toBe(true);
  });

  it("removes the clean worktree of a thread whose turn is still running", async () => {
    const result = await removeProjectWithWorktree("running", {
      prepare: () => {},
      inFlight: true,
    });

    expect(NodeFS.existsSync(result.worktree)).toBe(false);
    expect(result.registered).toBe(false);
    expect(NodeFS.existsSync(result.projectFolder)).toBe(false);
  });

  it("removes a worktree whose edits are committed but keeps its branch", async () => {
    const result = await removeProjectWithWorktree("committed", {
      prepare: (wt) => {
        NodeFS.appendFileSync(NodePath.join(wt, "README.md"), "committed\n");
        gitSync(wt, "commit", "-qam", "edit");
      },
    });

    expect(NodeFS.existsSync(result.worktree)).toBe(false);
    expect(result.registered).toBe(false);
    expect(result.branches).toContain(result.branch);
    expect(NodeFS.existsSync(result.projectFolder)).toBe(false);
  });

  it("keeps a worktree with uncommitted changes, its branch, and its project folder", async () => {
    const result = await removeProjectWithWorktree("dirty", {
      prepare: (wt) => NodeFS.appendFileSync(NodePath.join(wt, "README.md"), "edited\n"),
      inFlight: true,
    });

    expect(NodeFS.readFileSync(NodePath.join(result.worktree, "README.md"), "utf8")).toContain(
      "edited",
    );
    expect(result.registered).toBe(true);
    expect(result.branches).toContain(result.branch);
    expect(NodeFS.existsSync(result.projectFolder)).toBe(true);
  });

  it("keeps a project folder that holds files Scuttle did not create", async () => {
    const result = await removeProjectWithWorktree("stray", {
      prepare: (wt) => NodeFS.writeFileSync(NodePath.join(NodePath.dirname(wt), "notes.txt"), "x"),
    });

    expect(NodeFS.existsSync(result.worktree)).toBe(false);
    expect(NodeFS.readFileSync(NodePath.join(result.projectFolder, "notes.txt"), "utf8")).toBe("x");
  });

  it("removes the empty folder after a kept worktree is removed from the worktree list", async () => {
    const repo = makeTempGitRepo(app.root(), "listed");
    const folder = await app.run(
      Effect.gen(function* () {
        const agents = yield* AgentService.AgentService;
        const threads = yield* ThreadService.ThreadService;
        const worktrees = yield* WorktreeService.WorktreeService;
        const project = yield* (yield* ProjectService.ProjectService).create({
          path: repo,
          name: "listed",
        });
        const agent = (yield* agents.list()).find((a) => a.projectId === project.id)!;
        const thread = yield* threads.createIdle({
          projectId: project.id,
          title: "Kept",
          runtime: "worktree",
          branch: "main",
          modelSelection: agent.modelSelection,
          setupWorktree: true,
        });
        const worktree = thread.worktreePath!;
        NodeFS.writeFileSync(NodePath.join(worktree, "notes.txt"), "wip\n");
        yield* threads.remove(thread.id);
        yield* worktrees.removeProjectWorktree(project.id, { path: worktree, force: true });
        return NodePath.dirname(worktree);
      }),
    );

    expect(NodeFS.existsSync(folder)).toBe(false);
  });

  it("keeps the folder of a worktree that Scuttle did not create", async () => {
    const repo = makeTempGitRepo(app.root(), "attached");
    const folder = NodePath.join(app.root(), "user-worktrees");
    const worktree = NodePath.join(folder, "feature");
    gitSync(repo, "worktree", "add", "-q", "-b", "feature/user", worktree);
    await app.run(
      Effect.gen(function* () {
        const project = yield* (yield* ProjectService.ProjectService).create({
          path: repo,
          name: "attached",
        });
        yield* (yield* WorktreeService.WorktreeService).removeProjectWorktree(project.id, {
          path: worktree,
        });
      }),
    );

    expect(NodeFS.existsSync(worktree)).toBe(false);
    expect(NodeFS.existsSync(folder)).toBe(true);
  });
});
