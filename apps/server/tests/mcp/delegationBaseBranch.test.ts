import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { existsSync } from "node:fs";
import type { DelegateTaskMcpInput } from "../../src/mcp/delegateTaskArgs.ts";
import { type CrewHarness, makeCrewHarness, until } from "../support/crewHarness.ts";
import { gitSync } from "../support/gitRepo.ts";

describe("delegating from a named branch", () => {
  let crew: CrewHarness;
  beforeEach(async () => {
    crew = await makeCrewHarness();
  }, 30_000);
  afterEach(() => crew.dispose());

  const task = { title: "Fix", brief: "Fix it", runtime: "worktree" } as const;
  const delegate = (input: Partial<DelegateTaskMcpInput> = {}) =>
    crew.mcp.delegateTask(crew.captain, { ...task, ...input });
  const count = (table: "threads" | "agent_issues" | "agent_delegations") =>
    crew.db.query<{ total: number }, []>(`SELECT COUNT(*) AS total FROM ${table}`).get()?.total;
  const traces = () => ({
    threads: count("threads"),
    issues: count("agent_issues"),
    delegations: count("agent_delegations"),
    worktrees: gitSync(crew.project.path, "worktree", "list"),
    branches: gitSync(crew.project.path, "branch", "--list"),
  });

  it("rejects an unknown branch and leaves nothing behind", async () => {
    const before = traces();

    await expect(delegate({ branch: "mian" })).rejects.toThrow('Branch "mian" was not found');

    expect(traces()).toEqual(before);
  }, 30_000);

  it("rejects it through the REST service path, and before a worker joins the queue", async () => {
    await crew.delegate("Busy");
    await crew.run(crew.watcher.updateSettings(1));
    const before = traces();

    const viaRest = crew.run(
      crew.agents.delegateTask(crew.agent.id, {
        ...task,
        role: "medium",
        kind: "task",
        branch: "mian",
      }),
    );

    await expect(viaRest).rejects.toThrow('Branch "mian" was not found');
    await expect(delegate({ branch: "mian" })).rejects.toThrow('Branch "mian" was not found');
    expect(traces()).toEqual(before);
  }, 30_000);

  it("rejects a panel whose branch is unknown without starting any seat", async () => {
    const seat = {
      providerId: crew.agent.modelSelection.providerId,
      providerKind: "claude",
    } as const;
    crew.useStack({
      panel: [
        { ...seat, model: "one" },
        { ...seat, model: "two" },
      ],
    });
    const before = traces();

    await expect(
      crew.mcp.delegateSeats(crew.captain, { ...task, role: "panel", branch: "mian" }),
    ).rejects.toThrow('Branch "mian" was not found');
    expect(traces()).toEqual(before);
  }, 30_000);

  it("still falls back when no branch was named and the default branch is missing", async () => {
    crew.db.run("UPDATE projects SET default_branch = 'trunk'");

    const worker = await delegate();
    await crew.started(task.title);

    expect(existsSync(worker.worktreePath ?? "")).toBe(true);
  }, 30_000);

  it("fails a queued worker whose named branch was deleted while it waited", async () => {
    await crew.delegate("Busy");
    await crew.run(crew.watcher.updateSettings(1));
    gitSync(crew.project.path, "branch", "feature");
    await delegate({ branch: "feature" });
    gitSync(crew.project.path, "branch", "-D", "feature");

    crew.finish("Busy");
    await until(() => crew.active() === 0, 20_000);

    expect(crew.workers().find((worker) => worker.title === task.title)).toMatchObject({
      status: "failed",
      resultSummary: expect.stringContaining('Branch "feature" was not found'),
    });
  }, 30_000);

  it("lets a worker that shares a worktree join an issue that already has one", async () => {
    const issueId = (await crew.createIssue()).key;
    await delegate({ issueId });
    await crew.started(task.title);

    const helper = await delegate({
      title: "Help",
      issueId,
      shareWorktreeWith: crew.workers()[0]!.childThreadId,
    });

    expect(helper.status).toBe("running");
    expect(crew.workers()).toHaveLength(2);
  }, 30_000);

  it("ignores the branch of a worker that shares a worktree", async () => {
    await delegate();
    await crew.started(task.title);
    const [first] = crew.workers();

    const helper = await delegate({
      title: "Help",
      branch: "mian",
      shareWorktreeWith: first!.childThreadId,
    });

    expect(helper.status).toBe("running");
  }, 30_000);
});
