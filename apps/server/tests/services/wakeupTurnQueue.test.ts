import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { until } from "../support/crewHarness.ts";
import { makeQueueHarness, type QueueHarness } from "../support/queueHarness.ts";

const runUntilStopped = (input: HarnessTurnInput) =>
  new Promise<HarnessTurnResult>((resolve) => {
    input.signal.addEventListener("abort", () => resolve({ interrupted: true }));
  });

describe("a message sent while a bot reports a finished worker", () => {
  let env: QueueHarness;
  let spy: ReturnType<typeof spyOn<typeof claudeAdapter, "runTurn">>;
  let finishReport: (result: HarnessTurnResult) => void;
  beforeEach(async () => {
    env = await makeQueueHarness();
    const report = Promise.withResolvers<HarnessTurnResult>();
    finishReport = report.resolve;
    spy = spyOn(claudeAdapter, "runTurn")
      .mockImplementationOnce((input) => Promise.race([report.promise, runUntilStopped(input)]))
      .mockImplementation(async () => ({ finalText: "Ok." }));
  });
  afterEach(async () => {
    await env.dispose();
    spy.mockRestore();
  });

  const statuses = async () =>
    (await env.turns()).map((turn) => [turn.origin ?? "user", turn.status]);

  const startWakeup = () =>
    env.run(env.threads.sendTurn(env.thread.id, { prompt: "Worker done" }, { origin: "system" }));

  it("waits in the queue instead of steering, then runs once the report finishes", async () => {
    await startWakeup();
    const sent = await env.run(env.threads.dispatchTurn(env.thread.id, { prompt: "Thanks" }));
    expect(sent.kind).toBe("queued");
    expect(env.queued().map((item) => item.prompt)).toEqual(["Thanks"]);
    expect(await statuses()).toEqual([["system", "running"]]);

    finishReport({ finalText: "SIVI-16 is done." });
    await until(async () => (await statuses()).length === 2 && env.queued().length === 0);
    await until(async () => (await statuses()).every(([, status]) => status === "completed"));
    expect(await statuses()).toEqual([
      ["system", "completed"],
      ["user", "completed"],
    ]);
  });

  it("still stops the report when the person presses Stop", async () => {
    await startWakeup();
    await env.run(env.threads.interrupt(env.thread.id));
    await until(async () => (await statuses())[0]?.[1] === "interrupted");
  });
});
