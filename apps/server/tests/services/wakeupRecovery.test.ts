import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { AgentDelegation } from "@scuttle/contracts";
import {
  DELEGATION_WAKEUP_PROMPT,
  PARTIAL_WAKEUP_PROMPT,
} from "../../src/services/agent/agentDelegationWakeup.ts";
import { listOwedWakeups } from "../../src/services/agent/owedWakeupStore.ts";
import { type CrewHarness, makeCrewHarness, until } from "../support/crewHarness.ts";

const WAKEUP_DEBOUNCE_MS = 8;
// Longer than the partial wakeup debounce of 12 x WAKEUP_DEBOUNCE_MS.
const QUIET_MS = WAKEUP_DEBOUNCE_MS * 12 + 60;

describe("a wakeup that is stopped or interrupted", () => {
  let crew: CrewHarness;
  beforeEach(async () => {
    crew = await makeCrewHarness({}, { wakeupDebounceMs: WAKEUP_DEBOUNCE_MS });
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

  it("still sends the final one after the user stops their own turn that held it", async () => {
    for (const title of ["One", "Two"]) await crew.delegate(title);
    crew.finish("One");
    await settledWakeups(1);
    const release = crew.holdTurns();
    await crew.run(crew.agents.sendTurn(crew.agent.id, { prompt: "Busy" }));
    await cancel("Two");
    await Bun.sleep(QUIET_MS);
    await stopCaptain();
    release();
    await settledWakeups(2);
  });

  it("is sent even when it cannot be recorded for a restart", async () => {
    await crew.delegate("One");
    crew.db.exec(
      "CREATE TRIGGER fail_owed BEFORE INSERT ON owed_wakeups BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END",
    );
    crew.finish("One");
    await settledWakeups(1);
    expect(crew.workers()[0]?.status).toBe("completed");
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

describe("a worker with its own workers, once the question it is answering is dropped", () => {
  let crew: CrewHarness;
  let lead: AgentDelegation;
  beforeEach(async () => {
    crew = await makeCrewHarness({}, { wakeupDebounceMs: WAKEUP_DEBOUNCE_MS });
    lead = await crew.delegate("Lead");
  });
  afterEach(() => crew.dispose());

  const delegateFromLead = (title: string) =>
    crew.run(
      crew.agents.delegateFromThread(lead.childThreadId, {
        role: "small",
        kind: "task",
        title,
        brief: title,
        runtime: "local",
      }),
    );
  const leadTurns = () => crew.turns(lead.childThreadId);
  const leadWakeups = () => crew.wakeups(lead.childThreadId);
  const leadIs = (status: AgentDelegation["status"]) =>
    until(() => leadWorker()?.status === status);
  const leadWorker = () => crew.workers().find((worker) => worker.id === lead.id);
  const cancelWhileAsking = async (
    asker: AgentDelegation,
    beforeCancel: () => Promise<void> = async () => undefined,
  ) => {
    const release = crew.holdTurns();
    const asking = crew
      .run(crew.agents.askParentByDelegation(asker.id, { question: "Which branch?" }))
      .catch(() => undefined);
    await until(async () => (await leadTurns()).at(-1)?.origin === "bounce");
    await beforeCancel();
    await crew.run(crew.agents.cancelDelegationById(asker.id));
    await Bun.sleep(QUIET_MS);
    release();
    await asking;
  };

  it("still gets its final wakeup and then completes", async () => {
    await delegateFromLead("A");
    const asker = await delegateFromLead("B");
    crew.finish("Lead");
    crew.finish("A");
    await until(async () => (await leadWakeups()).some((turn) => turn.status === "completed"));
    await cancelWhileAsking(asker);
    await leadIs("completed");
    expect((await leadWakeups()).map((turn) => turn.userMessage)).toEqual([
      PARTIAL_WAKEUP_PROMPT,
      DELEGATION_WAKEUP_PROMPT,
    ]);
  });

  it("completes with its own report when nothing is left to wake it for", async () => {
    const asker = await delegateFromLead("B");
    crew.finish("Lead");
    await until(async () => (await leadTurns())[0]?.status === "completed");
    await cancelWhileAsking(asker);
    await leadIs("completed");
    expect(leadWorker()?.resultSummary).toBe("Lead report");
  });

  it("stays failed when its own turn had failed", async () => {
    const asker = await delegateFromLead("B");
    crew.fail("Lead");
    await leadIs("failed");
    await cancelWhileAsking(asker);
    await Bun.sleep(QUIET_MS);
    expect(leadWorker()?.status).toBe("failed");
  });

  it("completes when it had passed the question on to its own parent", async () => {
    const asker = await delegateFromLead("B");
    crew.finish("Lead");
    await until(async () => (await leadTurns())[0]?.status === "completed");
    let passedOn: Promise<unknown> = Promise.resolve();
    await cancelWhileAsking(asker, async () => {
      passedOn = crew
        .run(crew.agents.askParentByDelegation(lead.id, { question: "Which branch?" }))
        .catch(() => undefined);
      await leadIs("waiting_parent");
    });
    await leadIs("completed");
    await passedOn;
    expect(crew.active()).toBe(0);
  });

  it("fails again when a peer's message that reopened it was removed", async () => {
    const asker = await delegateFromLead("B");
    const peer = await crew.delegate("Peer");
    crew.fail("Lead");
    await leadIs("failed");
    await cancelWhileAsking(asker, async () => {
      await crew.run(crew.agents.messagePeer(peer.childThreadId, lead.id, "Hi"));
      const { queuedTurns } = await crew.run(crew.threads.getDetail(lead.childThreadId));
      await crew.run(crew.threads.cancelQueuedTurn(lead.childThreadId, queuedTurns?.[0]?.id ?? ""));
      await leadIs("running");
    });
    await leadIs("failed");
  });
});
