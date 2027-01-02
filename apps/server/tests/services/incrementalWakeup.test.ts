import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { ModelSelection } from "@scuttle/contracts";
import { ProviderId, type ThreadId } from "@scuttle/shared/ids";
import {
  CAPTAIN_WAKEUP_PROMPT,
  DELEGATION_WAKEUP_PROMPT,
  PARTIAL_WAKEUP_PROMPT,
} from "../../src/services/agent/agentDelegationWakeup.ts";
import { listDelegationsByParentThread } from "../../src/services/agent/agentWorkStore.ts";
import { cancelQueuedTurnOnThread } from "../../src/services/threadQueueDispatch.ts";
import { listQueuedTurnsByThread } from "../../src/services/threadQueueStore.ts";
import { type CrewHarness, makeCrewHarness, until } from "../support/crewHarness.ts";

const WAKEUP_DEBOUNCE_MS = 8;
// Longer than the partial wakeup debounce of 12 x WAKEUP_DEBOUNCE_MS.
const QUIET_MS = WAKEUP_DEBOUNCE_MS * 12 + 60;

const seat = (model: string): ModelSelection => ({
  providerId: ProviderId.make("claude"),
  providerKind: "claude",
  model,
});

describe("waking a coordinator as its workers settle", () => {
  let crew: CrewHarness;
  beforeEach(async () => {
    crew = await makeCrewHarness(
      {},
      { wakeupDebounceMs: WAKEUP_DEBOUNCE_MS, projectKind: "plain-folder" },
    );
  });
  afterEach(() => crew.dispose());

  const settledWakeups = (count: number, threadId?: ThreadId) =>
    until(async () => {
      const wakeups = await crew.wakeups(threadId);
      return wakeups.length === count && wakeups.every((turn) => turn.status !== "running");
    });
  const wakeupPrompts = () => crew.prompts.filter((prompt) => prompt.includes("Scuttle woke you"));
  const carries = (prompt: string | undefined) =>
    [...(prompt ?? "").matchAll(/^- \[\w+\] .*: (\S+) report$/gm)]
      .map((match) => match[1] ?? "")
      .toSorted();
  const panel = (models: ReadonlyArray<string>) => {
    crew.useStack({ panel: models.map(seat) });
    return crew.mcp.delegateSeats(crew.captain, { title: "Review", brief: "x", role: "panel" });
  };

  it("sends each result once: partial wakeups while others run, then a final one", async () => {
    for (const title of ["One", "Two", "Three"]) await crew.delegate(title);
    crew.finish("One");
    await settledWakeups(1);
    crew.finish("Two");
    await settledWakeups(2);
    crew.finish("Three");
    await settledWakeups(3);
    await Bun.sleep(QUIET_MS);

    expect((await crew.wakeups()).map((turn) => turn.userMessage)).toEqual([
      PARTIAL_WAKEUP_PROMPT,
      PARTIAL_WAKEUP_PROMPT,
      CAPTAIN_WAKEUP_PROMPT,
    ]);
    expect(wakeupPrompts().map(carries)).toEqual([["One"], ["Two"], ["Three"]]);
    expect(wakeupPrompts()[0]).toContain("Running delegations: 2");
    expect(crew.workers().every((worker) => worker.parentNotifiedAt !== undefined)).toBe(true);
  });

  it("shares one wakeup between workers that settle close together", async () => {
    for (const title of ["One", "Two", "Three"]) await crew.delegate(title);
    crew.finish("One");
    await until(() => crew.active() === 2);
    crew.finish("Two");
    await settledWakeups(1);
    await Bun.sleep(QUIET_MS);
    expect(wakeupPrompts().map(carries)).toEqual([["One", "Two"]]);
  });

  it("sends one final wakeup when the last worker settles before a partial one is due", async () => {
    for (const title of ["One", "Two"]) await crew.delegate(title);
    crew.finish("One");
    await until(() => crew.active() === 1);
    crew.finish("Two");
    await settledWakeups(1);
    expect((await crew.wakeups())[0]?.userMessage).toBe(CAPTAIN_WAKEUP_PROMPT);
    expect(wakeupPrompts().map(carries)).toEqual([["One", "Two"]]);
  });

  it("sends a result once when the clock steps back before the wakeup that carries it", async () => {
    const release = crew.holdTurns();
    await crew.run(crew.threads.sendTurn(crew.agent.primaryThreadId, { prompt: "Hello" }));
    await crew.delegate("One");
    crew.finish("One");
    await until(() => crew.active() === 0);
    crew.db.exec("UPDATE agent_delegations SET completed_at = '2999-01-01T00:00:00.000Z'");
    release();

    await settledWakeups(1);
    await Bun.sleep(QUIET_MS);
    expect(wakeupPrompts().map(carries)).toEqual([["One"]]);
    expect(crew.workers()[0]?.parentNotifiedAt).toBeDefined();
  });

  it("collects results that arrive during a wakeup into the next one", async () => {
    for (const title of ["One", "Two", "Three", "Four"]) await crew.delegate(title);
    const release = crew.holdTurns();
    crew.finish("One");
    await until(async () => (await crew.wakeups()).length === 1);
    crew.finish("Two");
    await until(() => crew.active() === 2);
    crew.finish("Three");
    await until(() => crew.active() === 1);
    await Bun.sleep(QUIET_MS);
    expect(await crew.wakeups()).toHaveLength(1);

    release();
    await settledWakeups(2);
    await Bun.sleep(QUIET_MS);
    expect(wakeupPrompts().map(carries)).toEqual([["One"], ["Three", "Two"]]);
  });

  it("does not wake for a worker canceled while others run", async () => {
    const first = await crew.delegate("One");
    await crew.delegate("Two");
    await crew.run(crew.agents.cancelDelegationById(first.id));
    await Bun.sleep(QUIET_MS);
    expect(await crew.wakeups()).toHaveLength(0);
  });

  it("holds a panel's results until every seat settles, and still reports other workers", async () => {
    await panel(["seat-a", "seat-b"]);
    await crew.delegate("One");
    crew.finish("seat-a");
    await until(() => crew.active() === 2);
    await Bun.sleep(QUIET_MS);
    expect(await crew.wakeups()).toHaveLength(0);

    crew.finish("One");
    await settledWakeups(1);
    expect(carries(wakeupPrompts()[0])).toEqual(["One"]);

    crew.finish("seat-b");
    await settledWakeups(2);
    expect(carries(wakeupPrompts()[1])).toEqual(["seat-a", "seat-b"]);
  });

  it("reports a panel of more than ten seats in one wakeup", async () => {
    const seats = Array.from({ length: 12 }, (_, i) => `seat-${i + 10}`);
    await panel(seats);
    for (const name of seats) crew.finish(name);
    await settledWakeups(1);
    await Bun.sleep(QUIET_MS);
    expect(wakeupPrompts().map(carries)).toEqual([seats]);
  });

  it("keeps a held seat's result out of the user's own turns", async () => {
    await panel(["seat-a", "seat-b"]);
    crew.finish("seat-a");
    await until(() => crew.active() === 1);
    await crew.run(crew.agents.sendTurn(crew.agent.id, { prompt: "How is it going?" }));
    await until(async () => (await crew.turns()).at(-1)?.status === "completed");
    expect(crew.prompts.at(-1)).toContain("Running delegations: 1");
    expect(crew.prompts.at(-1)).not.toContain("seat-a report");

    crew.finish("seat-b");
    await settledWakeups(1);
    expect(carries(wakeupPrompts()[0])).toEqual(["seat-a", "seat-b"]);
  });

  it("keeps a worker that coordinates its own crew open until its last worker settles", async () => {
    const lead = await crew.mcp.delegateTask(crew.captain, {
      title: "Lead",
      brief: "x",
      role: "small",
      runtime: "local",
    });
    const leadThread = crew.workers()[0]!.childThreadId;
    const asLead = { ...crew.captain, agentId: undefined, threadId: leadThread };
    for (const title of ["Scout-1", "Scout-2"])
      await crew.mcp.delegateTask(asLead, { title, brief: "x", role: "nano", runtime: "local" });
    crew.finish("Lead");
    await until(async () => (await crew.turns(leadThread))[0]?.status === "completed");

    crew.finish("Scout-1");
    await settledWakeups(1, leadThread);
    await Bun.sleep(QUIET_MS);
    expect((await crew.wakeups(leadThread))[0]?.userMessage).toBe(PARTIAL_WAKEUP_PROMPT);
    expect(crew.workers()[0]).toMatchObject({ id: lead.delegationId, status: "running" });
    expect(await crew.wakeups()).toHaveLength(0);

    crew.finish("Scout-2");
    await settledWakeups(2, leadThread);
    await settledWakeups(1);
    expect(crew.workers()[0]?.status).toBe("completed");
    expect((await crew.wakeups())[0]?.userMessage).toBe(CAPTAIN_WAKEUP_PROMPT);
  });

  it("wakes the captain when the queued message that held its results cannot start", async () => {
    crew.db.exec("UPDATE provider_configs SET enabled = 0 WHERE id = 'codex'");
    await crew.delegate("One");
    const release = crew.holdTurns();
    await crew.run(crew.agents.sendTurn(crew.agent.id, { prompt: "Busy" }));
    await crew.run(
      crew.threads.dispatchTurn(crew.agent.primaryThreadId, { prompt: "Queued", mode: "queue" }),
    );
    crew.db
      .query("UPDATE queued_turns SET model_selection_json = ?")
      .run('{"providerId":"codex","providerKind":"codex","model":"gpt-6.2-sol"}');
    crew.finish("One");
    await until(() => crew.active() === 0);
    await Bun.sleep(QUIET_MS);
    release();

    await settledWakeups(1);
    expect(carries(wakeupPrompts()[0])).toEqual(["One"]);
    const queued = await crew.run(crew.threads.listQueuedTurns(crew.agent.primaryThreadId));
    expect(queued.map((item) => item.prompt)).toEqual(["Queued"]);
  });

  it("wakes the captain when the queued message that held its results is canceled", async () => {
    const threadId = crew.agent.primaryThreadId;
    await crew.delegate("One");
    const release = crew.holdTurns();
    await crew.run(crew.agents.sendTurn(crew.agent.id, { prompt: "Busy" }));
    await crew.run(crew.threads.dispatchTurn(threadId, { prompt: "Queued", mode: "queue" }));
    crew.finish("One");
    await until(() => crew.active() === 0);
    await Bun.sleep(QUIET_MS);
    const unsubscribe = crew.eventBus.subscribe((event) => {
      if (event.kind !== "turn.upserted" || event.turn.userMessage !== "Busy") return;
      const [queued] = listQueuedTurnsByThread(crew.db, threadId);
      if (event.turn.status === "completed" && queued)
        cancelQueuedTurnOnThread(crew.db, crew.eventBus, threadId, queued.id);
    });
    release();
    await settledWakeups(1);
    unsubscribe();
    expect(carries(wakeupPrompts()[0])).toEqual(["One"]);
  });

  describe("when the last worker is canceled after a partial wakeup", () => {
    const cancel = (title: string) => {
      const worker = crew.workers().find((w) => w.title === title);
      return crew.run(crew.agents.cancelDelegationById(worker!.id));
    };
    const wakeupKinds = async () => (await crew.wakeups()).map((turn) => turn.userMessage);

    it("sends the final wakeup", async () => {
      for (const title of ["One", "Two"]) await crew.delegate(title);
      crew.finish("One");
      await settledWakeups(1);
      await cancel("Two");
      await settledWakeups(2);
      await Bun.sleep(QUIET_MS);
      expect(await wakeupKinds()).toEqual([PARTIAL_WAKEUP_PROMPT, CAPTAIN_WAKEUP_PROMPT]);
      expect(wakeupPrompts()[1]).toContain("[canceled]");
    });

    it("sends the final wakeup once the partial one has ended", async () => {
      for (const title of ["One", "Two"]) await crew.delegate(title);
      const release = crew.holdTurns();
      crew.finish("One");
      await until(async () => (await crew.wakeups()).length === 1);
      await cancel("Two");
      await Bun.sleep(QUIET_MS);
      release();
      await settledWakeups(2);
      await Bun.sleep(QUIET_MS);
      expect(await wakeupKinds()).toEqual([PARTIAL_WAKEUP_PROMPT, CAPTAIN_WAKEUP_PROMPT]);
    });

    it("sends no final wakeup when a queued message already showed the cancellation", async () => {
      for (const title of ["One", "Two"]) await crew.delegate(title);
      crew.finish("One");
      await settledWakeups(1);
      const release = crew.holdTurns();
      await crew.run(crew.agents.sendTurn(crew.agent.id, { prompt: "Busy" }));
      await crew.run(
        crew.threads.dispatchTurn(crew.agent.primaryThreadId, { prompt: "Queued", mode: "queue" }),
      );
      await cancel("Two");
      release();
      await until(async () => (await crew.turns()).at(-1)?.userMessage === "Queued");
      await Bun.sleep(QUIET_MS);
      expect(await wakeupKinds()).toEqual([PARTIAL_WAKEUP_PROMPT]);
    });

    it("lets a worker that coordinates a crew finish before its parent hears of it", async () => {
      await crew.delegate("Lead");
      const leadThread = crew.workers()[0]!.childThreadId;
      const asLead = { ...crew.captain, agentId: undefined, threadId: leadThread };
      for (const title of ["Scout-1", "Scout-2"])
        await crew.mcp.delegateTask(asLead, { title, brief: "x", role: "nano", runtime: "local" });
      crew.finish("Lead");
      crew.finish("Scout-1");
      await settledWakeups(1, leadThread);
      const scout = listDelegationsByParentThread(crew.db, leadThread).find(
        (worker) => worker.title === "Scout-2",
      );
      await crew.run(crew.agents.cancelDelegationById(scout!.id));
      await settledWakeups(1);
      await Bun.sleep(QUIET_MS);
      expect((await crew.wakeups(leadThread)).map((turn) => turn.userMessage)).toEqual([
        PARTIAL_WAKEUP_PROMPT,
        DELEGATION_WAKEUP_PROMPT,
      ]);
      expect(await wakeupKinds()).toEqual([CAPTAIN_WAKEUP_PROMPT]);
    });
  });
});
