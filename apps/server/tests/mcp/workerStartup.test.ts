import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { existsSync } from "node:fs";
import * as Effect from "effect/Effect";
import { WorktreeServiceError } from "../../src/services/WorktreeService.ts";
import { type CrewHarness, makeCrewHarness } from "../support/crewHarness.ts";
import { gitSync } from "../support/gitRepo.ts";

describe("worktree delegation startup", () => {
  let crew: CrewHarness;
  beforeEach(async () => {
    crew = await makeCrewHarness();
  }, 30000);
  afterEach(() => crew.dispose());
  const delegate = () =>
    crew.mcp.delegateTask(crew.captain, {
      kind: "pr",
      runtime: "worktree",
      branch: "main",
      title: "prepare",
      brief: "Check the repo",
    });
  const holdSetup = () => {
    const entered = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    const plan = crew.worktrees.planWorker;
    spyOn(crew.worktrees, "planWorker").mockImplementation((input) =>
      plan(input).pipe(
        Effect.map(
          (p) =>
            p && {
              ...p,
              checkout: p.checkout.pipe(
                Effect.tap(() =>
                  Effect.promise(() => {
                    entered.resolve();
                    return gate.promise;
                  }),
                ),
              ),
            },
        ),
      ),
    );
    return { entered: entered.promise, release: gate.resolve };
  };
  it("returns the worker and issue before setup completes and gates the first turn", async () => {
    const gate = holdSetup();
    const worker = await delegate();
    await gate.entered;
    expect(worker).toMatchObject({
      status: "running",
      key: expect.any(String),
      branch: expect.any(String),
      issue: { state: "in_progress" },
    });
    const [delegation] = crew.workers();
    expect(delegation?.starting).toBe(true);
    if (!delegation) throw new Error("Missing worker");
    const child = await crew.run(crew.threads.getDetail(delegation.childThreadId));
    expect(child.turns).toHaveLength(0);
    expect(child.thread.status.kind).toBe("idle");
    expect(crew.inputs).toHaveLength(0);
    expect(await crew.mcp.getTaskStatus(crew.captain, worker)).toMatchObject({
      currentActivity: "Preparing the worker's worktree",
    });
    const started = Promise.withResolvers<void>();
    const ready = Promise.withResolvers<void>();
    const unsubscribe = crew.eventBus.subscribe((event) => {
      if (event.kind === "turn.upserted" && event.turn.threadId === worker.childThreadId)
        started.resolve();
      if (
        event.kind === "agent.delegation.upserted" &&
        event.delegation.id === delegation.id &&
        !event.delegation.starting
      )
        ready.resolve();
    });
    gate.release();
    await Promise.all([started.promise, ready.promise]);
    unsubscribe();
    expect(crew.workers()[0]?.starting).toBe(false);
    expect(await crew.turns(delegation.childThreadId)).toHaveLength(1);
    crew.finish("prepare");
  }, 30000);
  it("keeps a failed checkout visible and wakes the lead with its reason", async () => {
    const plan = crew.worktrees.planWorker;
    spyOn(crew.worktrees, "planWorker").mockImplementation((input) =>
      plan(input).pipe(
        Effect.map(
          (p) =>
            p && {
              ...p,
              checkout: Effect.fail(
                new WorktreeServiceError({ reason: "invalid", detail: "Checkout refused" }),
              ),
            },
        ),
      ),
    );
    const woke = Promise.withResolvers<void>();
    const unsubscribe = crew.eventBus.subscribe((event) => {
      if (
        event.kind === "turn.upserted" &&
        event.turn.threadId === crew.captain.threadId &&
        event.turn.status === "completed"
      )
        woke.resolve();
    });
    const worker = await delegate();
    await woke.promise;
    expect(crew.workers()[0]).toMatchObject({ status: "failed", starting: false });
    unsubscribe();
    expect(await crew.mcp.getTaskStatus(crew.captain, worker)).toMatchObject({
      status: "failed",
      summary: expect.stringContaining("Checkout refused"),
    });
    expect(crew.inputs).toHaveLength(1);
    expect(JSON.stringify(crew.inputs[0]?.prompt)).toContain("Checkout refused");
  }, 30000);
  it("removes the checkout and its new branch on cancel during setup", async () => {
    const gate = holdSetup();
    const worker = await delegate();
    await gate.entered;
    expect(existsSync(worker.worktreePath!)).toBe(true);
    await crew.mcp.cancelTask(crew.captain, { delegationId: worker.delegationId });
    gate.release();
    expect(existsSync(worker.worktreePath!)).toBe(false);
    expect(gitSync(crew.project.path, "branch", "--list", worker.branch!)).toBe("");
    expect(crew.inputs).toHaveLength(0);
    expect(crew.workers()[0]).toMatchObject({ status: "canceled", starting: false });
  }, 30000);
});
