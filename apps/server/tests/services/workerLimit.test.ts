import { afterEach, describe, expect, it } from "bun:test";
import type { ModelSelection } from "@scuttle/contracts";
import { ProviderId, ThreadId } from "@scuttle/shared/ids";
import { listAllThreads } from "../../src/services/threadStore.ts";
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
  afterEach(() => crew.dispose());

  const fanOut = (count: number) => {
    crew.useStack({ council: Array.from({ length: count }, (_, i) => seat(`seat-${i + 1}`)) });
    return crew.mcp.delegateSeats(crew.captain, {
      title: "Review",
      brief: "Review it",
      role: "council",
    });
  };
  const threadCount = () => listAllThreads(crew.db).length;

  it("rejects the next worker before it creates anything, and says what to do", async () => {
    await start(2);
    await crew.delegate("One");
    await crew.delegate("Two");
    const before = threadCount();
    const over = crew.delegate("Three");
    await expect(over).rejects.toThrow("Scuttle already runs 2 of at most 2 workers");
    await expect(over).rejects.toThrow("SCUTTLE_MAX_ACTIVE_WORKERS");
    expect(threadCount()).toBe(before);
    expect(crew.workers().map((w) => w.title)).not.toContain("Three");
  });

  it("frees the place when a worker settles", async () => {
    await start(1);
    await crew.delegate("One");
    await expect(crew.delegate("Two")).rejects.toThrow("already runs 1 of at most 1");
    crew.finish("One");
    await until(() => crew.active() === 0);
    expect((await crew.delegate("Two")).status).toBe("running");
  });

  it("starts only as many workers as fit when calls arrive together", async () => {
    await start(2);
    const results = await Promise.allSettled(
      ["One", "Two", "Three", "Four"].map((title) => crew.delegate(title)),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(2);
    expect(crew.active()).toBe(2);
  });

  it("starts every seat of a council or none", async () => {
    await start(3);
    await crew.delegate("One");
    const over = fanOut(3);
    await expect(over).rejects.toThrow("this call for 3 workers started none of them (2 free)");
    expect(crew.active()).toBe(1);
    expect((await fanOut(2)).delegations).toHaveLength(2);
    expect(crew.active()).toBe(3);
  });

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
