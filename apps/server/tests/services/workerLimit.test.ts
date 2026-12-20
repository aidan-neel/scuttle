import { makeWorkerSettings } from "../../src/services/resources/workerSettings.ts";
import { existsSync } from "node:fs";
import { spyOn, afterEach, describe, expect, it } from "bun:test";
import type { ModelSelection } from "@scuttle/contracts";
import { ProviderId, ThreadId } from "@scuttle/shared/ids";

import { type CrewHarness, makeCrewHarness, until } from "../support/crewHarness.ts";
import { failStatusWrites } from "../support/statusWrites.ts";

const seat = (model: string): ModelSelection => ({
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model,
});

describe("the limit on active workers", () => {
  let crew: CrewHarness;
  const start = async (maxActiveWorkers: number | null) => {
    crew = await makeCrewHarness({ maxActiveWorkers });
  };
  afterEach(() => crew.dispose(), 15000);

  const fanOut = (count: number) => {
    crew.useStack({ council: Array.from({ length: count }, (_, i) => seat(`seat-${i + 1}`)) });
    return crew.mcp.delegateSeats(crew.captain, {
      runtime: "local",
      title: "Review",
      brief: "Review it",
      role: "council",
    });
  };
  it("returns a linked queue receipt, updates positions and starts FIFO", async () => {
    await start(1);
    await crew.delegate("One");
    const two = await crew.mcp.delegateTask(crew.captain, {
      title: "Two",
      brief: "Two",
      role: "small",
      runtime: "local",
    });
    expect(two).toMatchObject({ status: "queued", queue: { position: 1, reason: "cap" } });
    expect(two.link).toContain(two.key!);
    const three = await crew.delegate("Three");
    const status = () => crew.mcp.getTaskStatus(crew.captain, { delegationId: three.id });
    expect(await status()).toMatchObject({
      status: "queued",
      queue: { position: 2, reason: "cap" },
    });
    crew.finish("One");
    await crew.started("Two");
    expect(await status()).toMatchObject({
      status: "queued",
      queue: { position: 1, reason: "cap" },
    });
    crew.finish("Two");
    await crew.started("Three");
    expect((await status()).status).toBe("running");
  });

  it("publishes startup only between queue admission and the first checkout turn", async () => {
    await start(1);
    await crew.delegate("One");
    const settings = makeWorkerSettings(crew.db, 1, () => ({
      cpu: "normal",
      memory: "normal",
      cpuUsed: undefined,
    }));
    const events: unknown[] = [];
    let child: ThreadId | undefined;
    const unsubscribe = crew.eventBus.subscribe((event) => {
      if (event.kind === "turn.upserted" && event.turn.threadId === child) {
        events.push("turn");
        child = undefined;
      }
      if (event.kind === "agent.delegation.upserted" && event.delegation.title === "Two") {
        const worker = event.delegation;
        if (worker.status === "queued" && !worker.starting) return;
        if (worker.starting) child = worker.childThreadId;
        events.push({
          status: worker.status,
          starting: worker.starting,
          queue: worker.queue,
          context: settings.workerContext(),
        });
      }
    });
    const two = await crew.mcp.delegateTask(crew.captain, {
      title: "Two",
      brief: "Two",
      role: "small",
      runtime: "worktree",
      kind: "pr",
    });
    expect(crew.workers().find((w) => w.id === two.delegationId)).toMatchObject({
      status: "queued",
      starting: false,
      queue: { position: 1, reason: "cap" },
    });
    expect(settings.workerContext()).toContain("1 running, 1 queued, limit 1");
    crew.finish("One");
    await crew.started("Two");
    await until(() => events.length >= 3);
    unsubscribe();
    const context = "Workers: 1 running, 0 queued, limit 1. Host: CPU normal, memory normal.";
    expect(events).toEqual([
      { status: "running", starting: true, queue: undefined, context },
      "turn",
      { status: "running", starting: false, queue: undefined, context },
    ]);
    expect(crew.workers().find((w) => w.id === two.delegationId)?.starting).toBe(false);
  }, 15000);

  it("holds the checkout until admission and cancels a queued worker without starting", async () => {
    await start(1);
    await crew.delegate("One");
    const task = (title: string) =>
      crew.mcp.delegateTask(crew.captain, { title, brief: title, role: "small" });
    const two = await task("Two");
    const three = await task("Three");
    expect(existsSync(two.worktreePath!)).toBe(false);
    await crew.mcp.cancelTask(crew.captain, { delegationId: two.delegationId });
    crew.finish("One");
    await crew.started("Three");
    expect(existsSync(three.worktreePath!)).toBe(true);
    expect(existsSync(two.worktreePath!)).toBe(false);
    expect((await crew.mcp.getTaskStatus(crew.captain, two)).status).toBe("canceled");
  }, 15000);

  it("queues under pressure and automatically starts on recovery", async () => {
    await start(2);
    const block = spyOn(crew.watcher, "workerBlock").mockReturnValue("cpu");
    expect((await crew.delegate("Hot")).queue).toEqual({ position: 1, reason: "cpu" });
    const settings = makeWorkerSettings(crew.db, 2, () => ({
      cpu: "critical",
      memory: "warning",
      cpuUsed: 0.987,
    }));
    expect(settings.workerContext()).toBe(
      "Workers: 0 running, 1 queued, limit 2. Host: CPU critical (99%), memory warning.",
    );
    block.mockRestore();
    await crew.started("Hot");
  }, 10000);

  it("starts only as many workers as fit when calls arrive together", async () => {
    await start(2);
    const results = await Promise.all(
      ["One", "Two", "Three", "Four"].map((title) => crew.delegate(title)),
    );
    expect(results.filter((r) => r.status === "running")).toHaveLength(2);
    expect(results.filter((r) => r.status === "queued")).toHaveLength(2);
    for (const worker of results)
      if (worker.status === "queued") await crew.run(crew.agents.cancelDelegationById(worker.id));
  });

  it("queues each excess council seat", async () => {
    await start(1);
    const round = await fanOut(3);
    expect(round.delegations.map((d) => d.status)).toEqual(["running", "queued", "queued"]);
    expect(round.delegations.map((d) => d.queue?.position)).toEqual([undefined, 1, 2]);
    crew.finish("seat-1");
    await crew.started("seat-2");
  }, 15000);

  it("gives the place back when the worker cannot be created", async () => {
    await start(1);
    const onMain = crew.mcp.delegateTask(crew.captain, {
      title: "Bad branch",
      brief: "Bad branch",
      role: "small",
      headBranch: "not a branch name",
    });
    await expect(onMain).rejects.toThrow();
    expect(crew.active()).toBe(0);
    expect((await crew.delegate("One")).status).toBe("running");
  });

  it("gives the place back when the worker's turn cannot start", async () => {
    await start(1);
    const allowStatusWrites = failStatusWrites(crew.db, "running");
    await expect(crew.delegate("One")).rejects.toThrow("disk I/O error");
    expect(crew.active()).toBe(0);
    allowStatusWrites();
    expect((await crew.delegate("Two")).status).toBe("running");
  });

  it("gives the place back when a follow-up turn cannot start", async () => {
    await start(1);
    const first = await crew.delegate("One");
    crew.finish("One");
    await until(async () => (await crew.wakeups()).some((turn) => turn.status === "completed"));
    failStatusWrites(crew.db, "running");
    const followUp = crew.run(crew.agents.messageDelegation(first.id, "Again"));
    await expect(followUp).rejects.toThrow("disk I/O error");
    expect(crew.workers().find((w) => w.id === first.id)).toMatchObject({
      status: "completed",
      resultSummary: "One report",
    });
  });

  it("applies to a settled worker that a follow-up would reopen", async () => {
    await start(1);
    const first = await crew.delegate("One");
    crew.finish("One");
    await until(() => crew.active() === 0);
    await until(async () => (await crew.wakeups()).some((turn) => turn.status === "completed"));
    await crew.delegate("Two");

    const followUp = crew.run(crew.agents.messageDelegation(first.id, "Again"));
    await expect(followUp).rejects.toThrow("already runs 1 of at most 1");
    const peer = crew.run(
      crew.agents.messagePeer(ThreadId.make(crew.agent.primaryThreadId), first.id, "Again"),
    );
    await expect(peer).rejects.toThrow("already runs 1 of at most 1");
    expect(crew.workers().find((w) => w.id === first.id)).toMatchObject({
      status: "completed",
      resultSummary: "One report",
    });
  });

  it("is absent when it is turned off", async () => {
    await start(null);
    await Promise.all(["One", "Two", "Three"].map((title) => crew.delegate(title)));
    expect(crew.active()).toBe(3);
  });
});
