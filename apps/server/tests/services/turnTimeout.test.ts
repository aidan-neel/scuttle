import { afterAll, afterEach, beforeAll, describe, expect, it, spyOn } from "bun:test";
import { getHarnessAdapter } from "../../src/providers/registry.ts";
import { hydrateShellPath } from "../../src/providers/shellPath.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { DELEGATION_WAKEUP_PROMPT } from "../../src/services/agent/agentDelegationWakeup.ts";
import * as checkpointStore from "../../src/services/threadCheckpointStore.ts";
import { readThreadById } from "../../src/services/threadStore.ts";
import { sampleTurnClock, TurnTimeoutError } from "../../src/services/turnTimeout.ts";
import { type CrewHarness, makeCrewHarness, until } from "../support/crewHarness.ts";
import { makeQueueHarness } from "../support/queueHarness.ts";

const LIMIT_MS = 150;

// The turn's clock also covers this Git snapshot, which can outlast the limit on a slow machine and
// stop the turn before its provider starts.
let snapshot: { readonly mockRestore: () => void };
beforeAll(() => {
  snapshot = spyOn(checkpointStore, "capturePreTurnSnapshot").mockResolvedValue(null);
});
afterAll(() => snapshot.mockRestore());

describe("the working time of a turn", () => {
  const clock = { workedMs: 1_000, sampledAt: 10_000 };

  it("grows by the time since the last sample", () => {
    expect(sampleTurnClock(clock, { now: 10_400, waiting: false, maxStepMs: 1_000 })).toEqual({
      workedMs: 1_400,
      sampledAt: 10_400,
    });
  });

  it("stands still while the turn waits for an answer", () => {
    expect(sampleTurnClock(clock, { now: 10_400, waiting: true, maxStepMs: 1_000 })).toEqual({
      workedMs: 1_000,
      sampledAt: 10_400,
    });
  });

  it("counts one step at most when the machine slept between samples", () => {
    const slept = sampleTurnClock(clock, { now: 9_010_000, waiting: false, maxStepMs: 1_000 });
    expect(slept.workedMs).toBe(2_000);
  });

  it("never shrinks when the system clock moves back", () => {
    const back = sampleTurnClock(clock, { now: 4_000, waiting: false, maxStepMs: 1_000 });
    expect(back.workedMs).toBe(1_000);
  });

  it("names the limit in the error in whole units", () => {
    const message = (limitMs: number) => new TurnTimeoutError({ limitMs }).message;
    expect(message(14_400_000)).toContain("after 4 hours of work");
    expect(message(3_600_000)).toContain("after 1 hour of work");
    expect(message(1_800_000)).toContain("after 30 minutes of work");
    expect(message(1_800_000)).toContain("SCUTTLE_MAX_TURN_MINUTES");
  });
});

describe("a turn that works past the time limit", () => {
  beforeAll(hydrateShellPath);

  let crew: CrewHarness;
  const restores: Array<() => void> = [];
  const start = async (maxTurnMs: number | null = LIMIT_MS) => {
    crew = await makeCrewHarness({ maxTurnMs });
  };
  afterEach(async () => {
    await crew.dispose();
    for (const restore of restores.splice(0)) restore();
  });

  const mockTurn = (runTurn: (input: HarnessTurnInput) => Promise<HarnessTurnResult>) => {
    const spy = spyOn(getHarnessAdapter("claude"), "runTurn").mockImplementation(runTurn);
    restores.push(() => spy.mockRestore());
    return spy;
  };
  const send = (prompt: string) =>
    crew.run(crew.threads.sendTurn(crew.agent.primaryThreadId, { prompt }));
  const lastTurn = async () => (await crew.turns()).at(-1);
  const threadStatus = () => readThreadById(crew.db, crew.agent.primaryThreadId)?.status;

  it("is aborted, keeps its output, and fails with the limit as the reason", async () => {
    await start();
    let aborted = false;
    mockTurn(
      (input) =>
        new Promise((resolve) => {
          input.emit({ kind: "assistant.delta", text: "Partial answer." });
          input.signal.addEventListener("abort", () => {
            aborted = true;
            resolve({ interrupted: true });
          });
        }),
    );
    await send("Work");
    await until(async () => (await lastTurn())?.status === "failed");
    expect(aborted).toBe(true);
    expect(await lastTurn()).toMatchObject({
      assistantMessage: "Partial answer.",
      error: expect.stringContaining("its time limit"),
    });
    expect(threadStatus()).toMatchObject({
      kind: "error",
      message: expect.stringContaining("Send a message to continue"),
    });
  });

  it("frees its thread for the next message even when the provider ignores the abort", async () => {
    await start();
    const late = Promise.withResolvers<HarnessTurnResult>();
    let stuck: HarnessTurnInput | undefined;
    const spy = mockTurn((input) => {
      stuck = input;
      return late.promise;
    });
    const turn = await send("Hang");
    await until(async () => (await lastTurn())?.status === "failed");

    spy.mockImplementation(async () => ({ finalText: "Recovered." }));
    await send("Next");
    await until(async () => (await lastTurn())?.status === "completed");
    stuck?.emit({ kind: "assistant.delta", text: "Too late." });
    late.resolve({ finalText: "Too late." });
    await Bun.sleep(30);
    const turns = await crew.turns();
    expect(turns.find((t) => t.id === turn.id)).toMatchObject({
      status: "failed",
      assistantMessage: "",
    });
    expect(turns.at(-1)).toMatchObject({ userMessage: "Next", assistantMessage: "Recovered." });
    expect(threadStatus()).toEqual({ kind: "idle" });
  });

  it("declines what its provider asks after ignoring the abort", async () => {
    await start();
    let stuck: HarnessTurnInput | undefined;
    mockTurn((input) => {
      stuck = input;
      return new Promise(() => undefined);
    });
    await send("Hang");
    await until(async () => (await lastTurn())?.status === "failed");
    const answer = await new Promise((resolve) =>
      stuck?.emit({
        kind: "approval.requested",
        requestId: "1",
        approvalKind: "permission",
        title: "Run it?",
        options: [{ id: "yes", label: "Yes" }],
        resolve,
      }),
    );
    expect(answer).toEqual({ optionId: "decline", dismissed: true });
    expect((await lastTurn())?.approvals).toEqual([]);
  });

  it("keeps a message queued behind it", async () => {
    await start();
    mockTurn(
      (input) =>
        new Promise((resolve) =>
          input.signal.addEventListener("abort", () => resolve({ interrupted: true })),
        ),
    );
    await send("Work");
    await crew.run(
      crew.threads.dispatchTurn(crew.agent.primaryThreadId, { prompt: "Later", mode: "queue" }),
    );
    await until(async () => (await lastTurn())?.status === "failed");
    const queued = await crew.run(crew.threads.listQueuedTurns(crew.agent.primaryThreadId));
    expect(queued.map((item) => item.prompt)).toEqual(["Later"]);
  });

  it("wakes the parent of a delegated worker with the reason first", async () => {
    await start();
    await crew.delegate("Stuck");
    await until(async () => (await crew.wakeups()).some((t) => t.status === "completed"));
    expect(crew.workers()[0]).toMatchObject({
      status: "failed",
      resultSummary: expect.stringMatching(/^Scuttle stopped this turn after/),
    });
    expect((await crew.wakeups())[0]?.userMessage).toBe(DELEGATION_WAKEUP_PROMPT);
  });

  it("waits for a person to answer for as long as it takes", async () => {
    await start();
    mockTurn(async (input) => {
      const decision = await new Promise<string>((resolve) =>
        input.emit({
          kind: "approval.requested",
          requestId: "1",
          approvalKind: "question",
          title: "Continue?",
          options: [{ id: "yes", label: "Yes" }],
          resolve: ({ optionId }) => resolve(optionId),
        }),
      );
      return { finalText: `Answered ${decision}.` };
    });
    await send("Ask");
    await until(async () => (await lastTurn())?.approvals?.[0]?.status === "pending");
    await Bun.sleep(LIMIT_MS * 3);
    const [approval] = (await lastTurn())?.approvals ?? [];
    expect(approval?.status).toBe("pending");
    await crew.run(
      crew.threads.respondApproval(crew.agent.primaryThreadId, approval!.id, { optionId: "yes" }),
    );
    await until(async () => (await lastTurn())?.status === "completed");
    expect((await lastTurn())?.assistantMessage).toBe("Answered yes.");
  });

  it("stays interrupted when the user stopped it first", async () => {
    await start(LIMIT_MS);
    mockTurn(() => new Promise(() => undefined));
    await send("Hang");
    await crew.run(crew.threads.interrupt(crew.agent.primaryThreadId));
    await until(async () => (await lastTurn())?.status !== "running");
    expect(await lastTurn()).toMatchObject({ status: "interrupted" });
    expect((await lastTurn())?.error).toBeUndefined();
  });

  it("runs on when the limit is off", async () => {
    await start(null);
    const gate = Promise.withResolvers<HarnessTurnResult>();
    mockTurn(() => gate.promise);
    await send("Work");
    await Bun.sleep(LIMIT_MS * 2);
    expect((await lastTurn())?.status).toBe("running");
    gate.resolve({ finalText: "Done." });
    await until(async () => (await lastTurn())?.status === "completed");
  });
});

describe("a turn that outlives its server", () => {
  it("leaves the closed database alone", async () => {
    const spy = spyOn(getHarnessAdapter("claude"), "runTurn").mockImplementation(
      () => new Promise(() => undefined),
    );
    const env = await makeQueueHarness({ maxTurnMs: LIMIT_MS });
    await env.run(env.threads.sendTurn(env.thread.id, { prompt: "Hang" }));
    await until(() => spy.mock.calls.length === 1);
    await env.dispose();
    await Bun.sleep(LIMIT_MS);
    spy.mockRestore();
  });
});
