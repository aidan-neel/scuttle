import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { PARTIAL_WAKEUP_PROMPT } from "../../src/services/agent/agentDelegationWakeup.ts";
import { listOwedWakeups } from "../../src/services/agent/owedWakeupStore.ts";
import { type CrewHarness, makeCrewHarness, until } from "../support/crewHarness.ts";

// Longer than the harness's partial debounce of 12 x 15 ms.
const QUIET_MS = 300;

describe("a wakeup that is stopped or interrupted", () => {
  let crew: CrewHarness;
  beforeEach(async () => {
    crew = await makeCrewHarness();
  });
  afterEach(() => crew.dispose());

  const captainThread = () => crew.agent.primaryThreadId;
  const worker = (title: string) => crew.workers().find((w) => w.title === title)!;
  const cancel = (title: string) => crew.run(crew.agents.cancelDelegationById(worker(title).id));
  const stopCaptain = () => crew.run(crew.threads.interrupt(captainThread()));
  const settledWakeups = (count: number) =>
    until(async () => {
      const wakeups = await crew.wakeups();
      return wakeups.length === count && wakeups.every((turn) => turn.status !== "running");
    });
  const startPartialWakeup = async () => {
    for (const title of ["One", "Two", "Three"]) await crew.delegate(title);
    const release = crew.holdTurns();
    crew.finish("One");
    await until(async () => (await crew.wakeups()).length === 1);
    return release;
  };

  it("is not sent again when the user stops it after canceling another worker", async () => {
    const release = await startPartialWakeup();
    await cancel("Two");
    await Bun.sleep(QUIET_MS);
    await stopCaptain();
    release();
    await settledWakeups(1);
    await Bun.sleep(QUIET_MS);
    expect(await crew.wakeups()).toHaveLength(1);
    expect(listOwedWakeups(crew.db)).toEqual([]);
  });

  it("leaves what settled before the stop to the next wakeup", async () => {
    const release = await startPartialWakeup();
    crew.finish("Two");
    await until(() => crew.active() === 1);
    await stopCaptain();
    release();
    await settledWakeups(1);
    await Bun.sleep(QUIET_MS);
    expect(await crew.wakeups()).toHaveLength(1);

    crew.finish("Three");
    await settledWakeups(2);
    const last = crew.prompts.findLast((prompt) => prompt.includes("Scuttle woke you"));
    for (const title of ["One", "Two", "Three"]) expect(last).toContain(`${title} report`);
  });

  it("still sends the final one when canceling the last worker ends its question", async () => {
    for (const title of ["One", "Two"]) await crew.delegate(title);
    crew.finish("One");
    await settledWakeups(1);
    const release = crew.holdTurns();
    const asking = crew
      .run(crew.agents.askParentByDelegation(worker("Two").id, { question: "Which branch?" }))
      .catch(() => undefined);
    await until(async () => (await crew.turns()).at(-1)?.origin === "bounce");
    await cancel("Two");
    release();
    await asking;
    await settledWakeups(2);
    expect((await crew.wakeups())[0]?.userMessage).toBe(PARTIAL_WAKEUP_PROMPT);
  });

  it("stays owed while a queued message carries its results after a stop", async () => {
    await crew.delegate("One");
    const release = crew.holdTurns();
    await crew.run(crew.agents.sendTurn(crew.agent.id, { prompt: "Busy" }));
    for (const prompt of ["First", "Second"])
      await crew.run(crew.threads.dispatchTurn(captainThread(), { prompt, mode: "queue" }));
    crew.finish("One");
    await until(() => crew.active() === 0);
    await Bun.sleep(QUIET_MS);
    const owed: boolean[] = [];
    const unsubscribe = crew.eventBus.subscribe((event) => {
      if (event.kind !== "turn.upserted" || event.turn.userMessage !== "First") return;
      if (event.turn.status === "running") owed.push(listOwedWakeups(crew.db).length === 1);
    });
    await stopCaptain();
    release();
    await until(async () => (await crew.turns()).at(-1)?.userMessage === "Second");
    unsubscribe();
    expect(owed[0]).toBe(true);
    await until(() => listOwedWakeups(crew.db).length === 0);
  });

  it("is sent even when the rest of its worker's settlement cannot be saved", async () => {
    await crew.delegate("One");
    crew.db.exec(
      "CREATE TRIGGER fail_summary BEFORE UPDATE OF last_summary ON agents BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END",
    );
    crew.finish("One");
    await settledWakeups(1);
    expect(crew.workers()[0]?.status).toBe("completed");
  });
});
