import { afterEach, describe, expect, it } from "bun:test";
import type { AgentDelegation, ServerPushEvent } from "@scuttle/contracts";
import { readDelegationByDelegationId } from "../../src/services/agent/agentWorkStore.ts";
import { hasQueuedTurns } from "../../src/services/threadQueueStore.ts";
import { type CrewHarness, makeCrewHarness, until } from "../support/crewHarness.ts";

let crew: CrewHarness;
afterEach(() => crew.dispose());

const message = (worker: AgentDelegation, text: string) =>
  crew.run(crew.agents.messageDelegation(worker.id, text));
const row = (worker: AgentDelegation) => readDelegationByDelegationId(crew.db, worker.id);
const workerTurns = async (worker: AgentDelegation) =>
  (await crew.turns(worker.childThreadId)).map((turn) => [turn.userMessage, turn.status]);
const startWorker = async (title: string) => {
  const worker = await crew.delegate(title);
  await crew.started(title);
  return worker;
};
const recordStatuses = (worker: AgentDelegation) => {
  const statuses: string[] = [];
  crew.eventBus.subscribe((event: ServerPushEvent) => {
    if (event.kind !== "agent.delegation.upserted" || event.delegation.id !== worker.id) return;
    if (statuses.at(-1) !== event.delegation.status) statuses.push(event.delegation.status);
  });
  return statuses;
};

describe("a lead's message to a running worker", () => {
  it("runs after the current turn, in order, before the worker settles once", async () => {
    crew = await makeCrewHarness();
    const worker = await startWorker("Build");
    const statuses = recordStatuses(worker);

    expect(await message(worker, "Also strip env.")).toMatchObject({ delivery: "queued" });
    expect(await message(worker, "Then update the docs.")).toMatchObject({ delivery: "queued" });
    expect((await workerTurns(worker)).map(([, status]) => status)).toEqual(["running"]);

    crew.finish("Build");
    await until(async () => (await crew.wakeups()).some((turn) => turn.status === "completed"));

    expect((await workerTurns(worker)).slice(1)).toEqual([
      ["Also strip env.", "completed"],
      ["Then update the docs.", "completed"],
    ]);
    expect(statuses.filter((status) => status !== "running")).toEqual(["completed"]);
    expect(await crew.wakeups()).toHaveLength(1);
  });

  it("reports the delivery and the waiting messages through the MCP tool", async () => {
    crew = await makeCrewHarness();
    const worker = await startWorker("Build");

    const { result } = await crew.mcp.dispatchExtension(
      "scuttle_task_message",
      { delegationId: worker.id, message: "Also strip env." },
      crew.captain,
    );

    expect(result).toMatchObject({ status: "running", delivery: "queued", queuedMessages: 1 });
  });

  for (const moment of ["turn.upserted", "agent.delegation.upserted"] as const) {
    it(`is delivered once when it is sent on the settling worker's ${moment}`, async () => {
      crew = await makeCrewHarness();
      const worker = await startWorker("Build");
      const sent = Promise.withResolvers<unknown>();
      const unsubscribe = crew.eventBus.subscribe((event: ServerPushEvent) => {
        const settled =
          event.kind === moment &&
          (event.kind === "turn.upserted"
            ? event.turn.threadId === worker.childThreadId && event.turn.status === "completed"
            : event.kind === "agent.delegation.upserted" &&
              event.delegation.status === "completed");
        if (!settled) return;
        unsubscribe();
        message(worker, "One more thing.").then(sent.resolve, sent.reject);
      });

      crew.finish("Build");
      await sent.promise;
      await until(() => row(worker)?.resultSummary === "Ok.");

      expect((await workerTurns(worker)).slice(1)).toEqual([["One more thing.", "completed"]]);
      expect(row(worker)?.status).toBe("completed");
      expect(hasQueuedTurns(crew.db, worker.childThreadId)).toBe(false);
    });
  }

  it("is dropped when the worker is canceled", async () => {
    crew = await makeCrewHarness();
    const worker = await startWorker("Build");
    await message(worker, "Also strip env.");
    await message(worker, "Then update the docs.");

    await crew.run(crew.agents.cancelDelegationById(worker.id));
    await until(async () => (await workerTurns(worker))[0]?.[1] === "interrupted");
    await until(async () => (await crew.wakeups()).every((turn) => turn.status === "completed"));

    expect(hasQueuedTurns(crew.db, worker.childThreadId)).toBe(false);
    expect(await workerTurns(worker)).toHaveLength(1);
    expect(row(worker)?.status).toBe("canceled");
  });

  it("leaves the user's own queued message in place when the worker is canceled", async () => {
    crew = await makeCrewHarness();
    const worker = await startWorker("Build");
    await crew.run(
      crew.threads.dispatchTurn(worker.childThreadId, { prompt: "From the user", mode: "queue" }),
    );

    await crew.run(crew.agents.cancelDelegationById(worker.id));
    await until(async () => (await workerTurns(worker))[1]?.[1] === "completed");

    expect((await workerTurns(worker)).slice(1)).toEqual([["From the user", "completed"]]);
    expect(row(worker)?.status).toBe("canceled");
  });

  it("waits behind a failed turn, is named in the lead's results, and still goes first", async () => {
    crew = await makeCrewHarness();
    const worker = await startWorker("Build");
    await message(worker, "First addition.");

    crew.fail("Build");
    await until(async () => (await crew.wakeups()).some((turn) => turn.status === "completed"));
    expect(row(worker)?.status).toBe("failed");
    expect(crew.prompts.some((prompt) => prompt.includes("never started 1 queued message"))).toBe(
      true,
    );

    await message(worker, "Second addition.");
    await until(() => row(worker)?.status === "completed");
    expect((await workerTurns(worker)).slice(1)).toEqual([
      ["First addition.", "completed"],
      ["Second addition.", "completed"],
    ]);
  });

  it("does not keep the worker running when its message cannot start", async () => {
    crew = await makeCrewHarness();
    const worker = await startWorker("Build");
    await message(worker, "Also strip env.");
    crew.db.exec("UPDATE provider_configs SET enabled = 0 WHERE id = 'claude'");

    crew.finish("Build");
    await until(() => row(worker)?.status === "completed");

    expect(row(worker)?.resultSummary).toBe("Build report");
    expect(hasQueuedTurns(crew.db, worker.childThreadId)).toBe(true);
  });
});

describe("a lead's message to a worker that is not in a turn", () => {
  it("is rejected while the worker waits in the start queue", async () => {
    crew = await makeCrewHarness({ maxActiveWorkers: 1 });
    await startWorker("First");
    const waiting = await crew.delegate("Second");

    expect(waiting.status).toBe("queued");
    await expect(message(waiting, "Too early.")).rejects.toThrow("Message it once it starts");
    expect(hasQueuedTurns(crew.db, waiting.childThreadId)).toBe(false);
  });

  it("is rejected while the worker waits for an answer", async () => {
    crew = await makeCrewHarness();
    const worker = await startWorker("Build");
    const release = crew.holdTurns();
    const asked = crew.run(
      crew.agents.askParentByDelegation(worker.id, { question: "Which port?" }),
    );
    await until(() => row(worker)?.status === "waiting_parent");

    await expect(message(worker, "Use 4100.")).rejects.toThrow("Reply with scuttle_task_answer");

    release();
    await asked;
    expect(hasQueuedTurns(crew.db, worker.childThreadId)).toBe(false);
  });
});
