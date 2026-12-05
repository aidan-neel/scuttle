import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as AgentService from "../../src/services/AgentService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { gitSync, makeTempGitRepo } from "../support/gitRepo.ts";
import { useSharedApp } from "../support/sharedApp.ts";

describe("deleting a thread that owns a worktree", () => {
  const app = useSharedApp("scuttle-dirty-", { inMemoryDb: true });

  const deleteWorktreeThread = async (
    name: string,
    options: {
      readonly dirty: (worktree: string) => void;
      readonly discardWorktreeChanges?: boolean;
    },
  ) => {
    const repo = makeTempGitRepo(app.root(), name);
    const deleted = await app.run(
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
        options.dirty(thread.worktreePath!);
        yield* threads.remove(thread.id, {
          discardWorktreeChanges: options.discardWorktreeChanges === true,
        });
        return { branch: thread.branch, worktree: thread.worktreePath! };
      }),
    );
    const branches = gitSync(repo, "for-each-ref", "--format=%(refname:short)", "refs/heads");
    return { ...deleted, branches: branches.split("\n") };
  };

  it("keeps the worktree and an untracked file when the user did not ask to discard", async () => {
    const { worktree, branch, branches } = await deleteWorktreeThread("untracked", {
      dirty: (wt) => NodeFS.writeFileSync(NodePath.join(wt, "notes.txt"), "unsaved work\n"),
    });

    expect(NodeFS.readFileSync(NodePath.join(worktree, "notes.txt"), "utf8")).toBe(
      "unsaved work\n",
    );
    expect(branches).toContain(branch);
  });

  it("keeps the worktree and a modified tracked file when the user did not ask to discard", async () => {
    const { worktree } = await deleteWorktreeThread("modified", {
      dirty: (wt) => NodeFS.appendFileSync(NodePath.join(wt, "README.md"), "edited\n"),
    });

    expect(NodeFS.readFileSync(NodePath.join(worktree, "README.md"), "utf8")).toContain("edited");
  });

  it("removes a clean worktree and its untouched branch", async () => {
    const { worktree, branches } = await deleteWorktreeThread("clean", { dirty: () => {} });

    expect(NodeFS.existsSync(worktree)).toBe(false);
    expect(branches).toEqual(["main"]);
  });

  it("removes a dirty worktree when the user asked to discard its changes", async () => {
    const { worktree } = await deleteWorktreeThread("discard", {
      dirty: (wt) => NodeFS.writeFileSync(NodePath.join(wt, "notes.txt"), "throwaway\n"),
      discardWorktreeChanges: true,
    });

    expect(NodeFS.existsSync(worktree)).toBe(false);
  });
});
