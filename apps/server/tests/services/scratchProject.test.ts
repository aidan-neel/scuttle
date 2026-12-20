import { describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { SCRATCH_PROJECT_NAME } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as AgentService from "../../src/services/AgentService.ts";
import * as ProjectService from "../../src/services/ProjectService.ts";
import * as ThreadService from "../../src/services/ThreadService.ts";
import { SONNET_4_5 } from "../support/appRun.ts";
import { useSharedApp } from "../support/sharedApp.ts";

const app = useSharedApp("scuttle-scratch-");

const ensureScratch = Effect.flatMap(ProjectService.ProjectService, (projects) =>
  projects.ensureScratch({}),
);

const listScratch = Effect.flatMap(ProjectService.ProjectService, (projects) =>
  projects.list(),
).pipe(Effect.map((projects) => projects.filter((project) => project.isScratch)));

describe("ProjectService.ensureScratch", () => {
  it("creates one No project folder under the data dir and reuses it on every call", async () => {
    const first = await app.run(ensureScratch);
    const second = await app.run(ensureScratch);

    expect(first).toMatchObject({
      name: SCRATCH_PROJECT_NAME,
      isScratch: true,
      isGitRepo: false,
      path: NodePath.join(app.root(), "scratch"),
    });
    expect(second.id).toBe(first.id);
    expect(NodeFS.statSync(first.path).isDirectory()).toBe(true);
    expect(await app.run(listScratch)).toHaveLength(1);
  });

  it("recreates the folder when it was deleted from disk", async () => {
    const scratch = await app.run(ensureScratch);
    NodeFS.rmSync(scratch.path, { recursive: true, force: true });

    const again = await app.run(ensureScratch);

    expect(again.id).toBe(scratch.id);
    expect(NodeFS.existsSync(scratch.path)).toBe(true);
  });

  it("seeds only the default agent for the No project folder", async () => {
    const scratch = await app.run(ensureScratch);
    const agents = await app.run(
      Effect.flatMap(AgentService.AgentService, (service) => service.list()),
    );

    expect(agents.filter((agent) => agent.projectId === scratch.id)).toEqual([
      expect.objectContaining({ isDefault: true }),
    ]);
  });

  it("refuses to rename the No project group", async () => {
    const scratch = await app.run(ensureScratch);
    const renamed = app.run(
      Effect.flatMap(ProjectService.ProjectService, (projects) =>
        projects.update(scratch.id, { name: "Scratchpad" }),
      ),
    );

    await expect(renamed).rejects.toThrow("keeps its name");
  });

  it("keeps the scratch project when clearing the default agent’s workspace", async () => {
    const scratch = await app.run(ensureScratch);
    await app.run(Effect.flatMap(AgentService.AgentService, (agents) => agents.list()));
    await app.run(
      Effect.flatMap(ProjectService.ProjectService, (projects) => projects.remove(scratch.id)),
    );

    const fresh = await app.run(ensureScratch);

    expect(fresh.id).toBe(scratch.id);
    expect(await app.run(listScratch)).toHaveLength(1);
  });
});

describe("threads without a project", () => {
  it("run locally in the scratch folder even when a worktree is requested", async () => {
    const scratch = await app.run(ensureScratch);
    NodeFS.rmSync(scratch.path, { recursive: true, force: true });

    const thread = await app.run(
      Effect.flatMap(ThreadService.ThreadService, (threads) =>
        threads.createIdle({
          projectId: scratch.id,
          title: "Quick question",
          runtime: "worktree",
          branch: "main",
          modelSelection: SONNET_4_5,
          setupWorktree: true,
        }),
      ),
    );

    expect(thread).toMatchObject({
      projectId: scratch.id,
      projectName: SCRATCH_PROJECT_NAME,
      runtime: "local",
      cwd: scratch.path,
    });
    expect(thread.worktreePath).toBeUndefined();
    expect(NodeFS.existsSync(NodePath.join(scratch.path, ".git"))).toBe(false);
    expect(NodeFS.statSync(scratch.path).isDirectory()).toBe(true);
  });
});
