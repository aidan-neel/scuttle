import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import type { Agent, ServerPushEvent } from "@scuttle/contracts";
import type { ThreadId } from "@scuttle/shared/ids";
import { getHarnessAdapter } from "../../src/providers/registry.ts";
import { readAgentById } from "../../src/services/agent/agentStore.ts";
import { SONNET_4_5 } from "../support/appRun.ts";
import { type CrewHarness, makeCrewHarness, until } from "../support/crewHarness.ts";

const FIRST_PROMPT = "Rewind step one";
const SECOND_PROMPT = "Rewind step two";
const FIRST_REPLY = "Created notes.txt with alpha.";
const SECOND_REPLY = "Appended beta to notes.txt.";

describe("Rewinding a thread refreshes the bot's last summary", () => {
  let crew: CrewHarness;
  let upserts: Array<Agent>;

  beforeEach(async () => {
    crew = await makeCrewHarness();
    const spy = spyOn(getHarnessAdapter("claude"), "runTurn");
    const fallback = spy.getMockImplementation()!;
    spy.mockImplementation(async (input) => {
      if (input.prompt.includes(FIRST_PROMPT)) return { finalText: FIRST_REPLY };
      if (input.prompt.includes(SECOND_PROMPT)) return { finalText: SECOND_REPLY };
      return fallback(input);
    });
    upserts = [];
    crew.eventBus.subscribe((event: ServerPushEvent) => {
      if (event.kind === "agent.upserted") upserts.push(event.agent);
    });
  });

  afterEach(() => crew.dispose());

  const summary = () => readAgentById(crew.db, crew.agent.id)?.lastSummary;

  const sendAndSettle = async (threadId: ThreadId, prompt: string, checkpoints: number) => {
    await crew.run(crew.threads.sendTurn(threadId, { prompt }));
    await until(async () => {
      const detail = await crew.run(crew.threads.getDetail(threadId));
      return (
        detail.turns.every((turn) => turn.status !== "running") &&
        (detail.checkpoints?.length ?? 0) >= checkpoints
      );
    });
  };

  const runTwoBotTurns = async () => {
    await sendAndSettle(crew.agent.primaryThreadId, FIRST_PROMPT, 2);
    await sendAndSettle(crew.agent.primaryThreadId, SECOND_PROMPT, 3);
    await until(() => summary() === SECOND_REPLY);
    upserts.length = 0;
  };

  const rewind = (threadId: ThreadId, checkpointOrdinal: number) =>
    crew.run(crew.threads.rewindThread(threadId, { checkpointOrdinal, restoreFiles: false }));

  it("restores the summary to the surviving turn's reply and publishes the agent", async () => {
    await runTwoBotTurns();

    const result = await rewind(crew.agent.primaryThreadId, 1);

    expect(result.turns.map((turn) => turn.userMessage)).toEqual([FIRST_PROMPT]);
    expect(summary()).toBe(FIRST_REPLY);
    expect(upserts.map((agent) => agent.lastSummary)).toEqual([FIRST_REPLY]);
  });

  it("clears the summary when the rewind removes every turn", async () => {
    await runTwoBotTurns();

    const result = await rewind(crew.agent.primaryThreadId, 0);

    expect(result.turns).toEqual([]);
    expect(summary()).toBeUndefined();
    expect(upserts).toHaveLength(1);
    expect(upserts[0]?.id).toBe(crew.agent.id);
    expect(upserts[0]?.lastSummary).toBeUndefined();
  });

  it("leaves the summary alone when the rewind removes no turns", async () => {
    await runTwoBotTurns();

    await rewind(crew.agent.primaryThreadId, 2);

    expect(summary()).toBe(SECOND_REPLY);
    expect(upserts).toEqual([]);
  });

  it("rewinds a thread no bot owns without touching any bot", async () => {
    await runTwoBotTurns();
    const plain = await crew.run(
      crew.threads.createIdle({
        projectId: crew.project.id,
        title: "Plain",
        runtime: "local",
        branch: "main",
        modelSelection: SONNET_4_5,
      }),
    );
    await sendAndSettle(plain.id, FIRST_PROMPT, 2);
    upserts.length = 0;

    const result = await rewind(plain.id, 0);

    expect(result.turns).toEqual([]);
    expect(summary()).toBe(SECOND_REPLY);
    expect(upserts).toEqual([]);
  });
});
