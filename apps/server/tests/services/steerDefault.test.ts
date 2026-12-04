import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import type { SendTurnInput } from "@scuttle/contracts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { makeQueueHarness, type QueueHarness } from "../support/queueHarness.ts";

const runUntilStopped = (input: HarnessTurnInput) =>
  new Promise<HarnessTurnResult>((resolve) => {
    input.signal.addEventListener("abort", () => resolve({ interrupted: true }));
  });

describe("a person's message sent while a turn runs", () => {
  let env: QueueHarness;
  let spy: ReturnType<typeof spyOn<typeof claudeAdapter, "runTurn">>;
  beforeEach(async () => {
    env = await makeQueueHarness();
    spy = spyOn(claudeAdapter, "runTurn").mockImplementation(runUntilStopped);
  });
  afterEach(async () => {
    await env.dispose();
    spy.mockRestore();
  });

  const startRun = (origin: "user" | "system") =>
    env.run(env.threads.sendTurn(env.thread.id, { prompt: "First ask" }, { origin }));
  const send = (input: SendTurnInput) => env.run(env.threads.dispatchTurn(env.thread.id, input));

  it("steers when no mode is given", async () => {
    await startRun("user");
    const sent = await send({ prompt: "Use the other file" });
    expect(sent.kind).toBe("steered");
    expect(env.queued()).toEqual([]);
  });

  it("steers in auto mode", async () => {
    await startRun("user");
    expect((await send({ prompt: "Use the other file", mode: "auto" })).kind).toBe("steered");
  });

  it("queues only when the person opts into queue", async () => {
    await startRun("user");
    const sent = await send({ prompt: "Then add tests", mode: "queue" });
    expect(sent.kind).toBe("queued");
    expect(env.queued().map((item) => item.prompt)).toEqual(["Then add tests"]);
    expect((await env.turns()).map((turn) => turn.status)).toEqual(["running"]);
  });

  it("still queues behind a bot's wakeup report, even when steer is asked for", async () => {
    await startRun("system");
    const sent = await send({ prompt: "Thanks", mode: "steer" });
    expect(sent.kind).toBe("queued");
    expect(env.queued().map((item) => item.prompt)).toEqual(["Thanks"]);
  });
});
