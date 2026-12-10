import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import type { SendTurnInput } from "@scuttle/contracts";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import { until } from "../support/crewHarness.ts";
import {
  makeBotThread,
  makeQueueHarness,
  type QueueHarness,
  runUntilStopped,
} from "../support/queueHarness.ts";

const threadKinds = [
  { kind: "project thread", setup: (_env: QueueHarness) => undefined },
  { kind: "bot thread", setup: (env: QueueHarness) => void makeBotThread(env) },
] as const;

describe.each(threadKinds)("a person's message during a wakeup turn on a $kind", ({ setup }) => {
  let env: QueueHarness;
  let spy: ReturnType<typeof spyOn<typeof claudeAdapter, "runTurn">>;
  beforeEach(async () => {
    env = await makeQueueHarness();
    setup(env);
    spy = spyOn(claudeAdapter, "runTurn")
      .mockImplementationOnce(runUntilStopped)
      .mockImplementation(async () => ({ finalText: "Ok." }));
  });
  afterEach(async () => {
    await env.dispose();
    spy.mockRestore();
  });

  const startWakeup = () =>
    env.run(env.threads.sendTurn(env.thread.id, { prompt: "Worker done" }, { origin: "system" }));
  const send = (input: SendTurnInput) => env.run(env.threads.dispatchTurn(env.thread.id, input));
  const history = async () =>
    (await env.turns()).map((turn) => [turn.origin ?? "user", turn.userMessage, turn.status]);

  it("steers the wakeup when the person asks to steer", async () => {
    await startWakeup();
    const sent = await send({ prompt: "Stop and use the other file", mode: "steer" });
    expect(sent.kind).toBe("steered");
    expect(env.queued()).toEqual([]);
    await until(async () => (await history())[0]?.[2] === "interrupted");
  });

  it("queues behind the wakeup when the person asks to queue", async () => {
    await startWakeup();
    expect((await send({ prompt: "Also check the footer", mode: "queue" })).kind).toBe("queued");
    expect(await history()).toEqual([["system", "Worker done", "running"]]);
  });
});
