import { afterEach, describe, expect, it } from "bun:test";
import type { AgentDelegation } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { STOP_ALL_REASON, stopAllNote } from "../../src/services/agent/agentCrewControl.ts";
import { readDelegationByDelegationId } from "../../src/services/agent/agentWorkStore.ts";
import { type CrewHarness, makeCrewHarness, until } from "../support/crewHarness.ts";

let crew: CrewHarness;
afterEach(() => crew.dispose());

const rowOf = (worker: AgentDelegation) => readDelegationByDelegationId(crew.db, worker.id);

const running = async (worker: AgentDelegation) => {
  await crew.started(worker.title);
  await until(async () =>
    (await crew.turns(worker.childThreadId)).some((turn) => turn.status === "running"),
  );
};

const idle = (worker: AgentDelegation) =>
  until(
    async () =>
      (await crew.run(crew.threads.getDetail(worker.childThreadId))).thread.status.kind !==
      "running",
  );

describe("Stop all workers", () => {
  it("cancels the workers with the Stop all reason and tells the bot once which ones stopped", async () => {
    crew = await makeCrewHarness();
    const build = await crew.delegate("Build");
    const test = await crew.delegate("Test");
    await running(build);
    await running(test);

    const stopped = await crew.run(crew.agents.stopWorkers(crew.agent.primaryThreadId));

    expect(stopped.map((worker) => worker.title).sort()).toEqual(["Build", "Test"]);
    for (const worker of [build, test]) {
      expect(rowOf(worker)?.status).toBe("canceled");
      expect(rowOf(worker)?.resultSummary).toBe(`Canceled: ${STOP_ALL_REASON}`);
    }
    const note = stopAllNote(stopped);
    expect(note).toContain(`${build.key} ("Build")`);
    expect(note).toContain(`${test.key} ("Test")`);
    expect(note).not.toContain("stopped the thread");

    await until(async () => (await crew.turns()).some((turn) => turn.status === "completed"));
    await Bun.sleep(100);
    const parentTurns = await crew.turns();
    expect(parentTurns.map((turn) => [turn.origin, turn.userMessage, turn.status])).toEqual([
      ["system", note, "completed"],
    ]);
    expect(await crew.wakeups()).toHaveLength(0);
  });

  it("does nothing to the bot when no worker is running", async () => {
    crew = await makeCrewHarness();

    expect(await crew.run(crew.agents.stopWorkers(crew.agent.primaryThreadId))).toEqual([]);
    await Bun.sleep(100);
    expect(await crew.turns()).toEqual([]);
  });
});

describe("resuming a canceled worker", () => {
  it("reopens it as running in its own thread instead of starting a new worker", async () => {
    crew = await makeCrewHarness();
    const worker = await crew.delegate("Resumable");
    await running(worker);
    const busy = await crew.run(
      Effect.flip(crew.agents.messageDelegation(worker.id, "Too early.")),
    );
    expect(busy.detail).toContain("still running");

    await crew.run(crew.agents.stopWorkers(crew.agent.primaryThreadId));
    expect(rowOf(worker)?.status).toBe("canceled");
    await idle(worker);

    const resumed = await crew.run(crew.agents.messageDelegation(worker.id, "Pick it back up."));

    expect(resumed.delegation).toMatchObject({ id: worker.id, status: "running" });
    expect(resumed.delegation.resultSummary).toBeUndefined();
    expect(rowOf(worker)?.status).toBe("running");
    await until(() => rowOf(worker)?.status === "completed");
    const turns = await crew.turns(worker.childThreadId);
    expect(turns.map((turn) => [turn.origin ?? "user", turn.status])).toEqual([
      ["user", "interrupted"],
      ["agent", "completed"],
    ]);
    expect(turns[1]?.id).toBe(resumed.turnId);
    expect(crew.workers().map((row) => row.id)).toEqual([worker.id]);
  });
});
