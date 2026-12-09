import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import type { SendTurnInput } from "@scuttle/contracts";
import { AgentId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { claudeAdapter } from "../../src/providers/claudeAdapter.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { insertAgent } from "../../src/services/agent/agentStore.ts";
import { until } from "../support/crewHarness.ts";
import { CLAUDE, makeQueueHarness, type QueueHarness } from "../support/queueHarness.ts";

const NOW = "2026-12-09T00:00:00.000Z";

const runUntilStopped = (input: HarnessTurnInput) =>
  new Promise<HarnessTurnResult>((resolve) => {
    input.signal.addEventListener("abort", () => resolve({ interrupted: true }));
  });

const makeBotThread = (env: QueueHarness) =>
  insertAgent(env.db, {
    id: AgentId.make("agent-1"),
    projectId: env.thread.projectId,
    projectName: "queue",
    projectPath: env.thread.cwd,
    name: "Bot",
    purpose: "",
    primaryThreadId: env.thread.id,
    runtime: "local",
    modelSelection: CLAUDE,
    modelStack: {},
    instructionsMd: "",
    pinned: false,
    needsAttention: false,
    createdAt: NOW,
    updatedAt: NOW,
  });

describe("a person's message sent while a bot's turn runs", () => {
  let env: QueueHarness;
  let spy: ReturnType<typeof spyOn<typeof claudeAdapter, "runTurn">>;
  let finishFirst: (result: HarnessTurnResult) => void;
  beforeEach(async () => {
    env = await makeQueueHarness();
    makeBotThread(env);
    const first = Promise.withResolvers<HarnessTurnResult>();
    finishFirst = first.resolve;
    spy = spyOn(claudeAdapter, "runTurn")
      .mockImplementationOnce((input) => Promise.race([first.promise, runUntilStopped(input)]))
      .mockImplementation(async () => ({ finalText: "Ok." }));
  });
  afterEach(async () => {
    await env.dispose();
    spy.mockRestore();
  });

  const startRun = () =>
    env.run(env.threads.sendTurn(env.thread.id, { prompt: "Fix the tabs" }, { origin: "user" }));
  const send = (input: SendTurnInput) => env.run(env.threads.dispatchTurn(env.thread.id, input));
  const history = async () =>
    (await env.turns()).map((turn) => [turn.origin ?? "user", turn.userMessage, turn.status]);

  it("queues when no mode is given, so the bot's report is not cut off", async () => {
    await startRun();
    const sent = await send({ prompt: "Also check the footer" });
    expect(sent.kind).toBe("queued");
    expect(env.queued().map((item) => item.prompt)).toEqual(["Also check the footer"]);
    expect(await history()).toEqual([["user", "Fix the tabs", "running"]]);
  });

  it("still steers when the person asks to steer", async () => {
    await startRun();
    expect((await send({ prompt: "Use the other file", mode: "steer" })).kind).toBe("steered");
    await until(async () => (await history())[0]?.[2] === "interrupted");
  });

  it("runs the queued message before a wakeup that arrives while the queue starts", async () => {
    await startRun();
    await send({ prompt: "Also check the footer" });
    const gate = Promise.withResolvers<void>();
    const getConfig = env.providers.getConfig;
    const configSpy = spyOn(env.providers, "getConfig").mockImplementationOnce((id) =>
      Effect.promise(() => gate.promise).pipe(Effect.andThen(getConfig(id))),
    );

    finishFirst({ finalText: "Dispatched a design worker." });
    await until(async () => (await history())[0]?.[2] === "completed");
    const wakeup = await env.run(
      env.threads
        .dispatchTurn(env.thread.id, { prompt: "Worker done" }, { origin: "system" })
        .pipe(Effect.flip),
    );
    expect(wakeup.detail).toContain("already has a turn running");

    gate.resolve();
    await until(async () => (await history()).length === 2 && env.queued().length === 0);
    await until(async () => (await history()).every(([, , status]) => status === "completed"));
    expect(await history()).toEqual([
      ["user", "Fix the tabs", "completed"],
      ["user", "Also check the footer", "completed"],
    ]);
    configSpy.mockRestore();
  });
});
