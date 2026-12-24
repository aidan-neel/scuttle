import { afterEach, beforeEach, describe, expect, it, spyOn } from "bun:test";
import type { AgentDelegation, ServerPushEvent, ThreadTurn } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { getHarnessAdapter } from "../../src/providers/registry.ts";
import type { HarnessTurnInput, HarnessTurnResult } from "../../src/providers/types.ts";
import { readAgentById } from "../../src/services/agent/agentStore.ts";
import { recordAgentReply } from "../../src/services/agent/agentReplySummary.ts";
import { readTurnById, readTurnsForThread } from "../../src/services/turnQueries.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import { type CrewHarness, makeCrewHarness, until } from "../support/crewHarness.ts";

const CAPTAIN_REPLY = "Plan is set.";
const BOUNCE_ANSWER = "Use port 4100.";
const CAPTAIN_PROMPT = "Plan the crew";
const BOUNCE_PROMPT = "Worker question from";
const LINKED_QUESTION = "SELECT 1 FROM agent_delegation_questions WHERE parent_turn_id IS NOT NULL";

describe("Bounce turn visibility", () => {
  let crew: CrewHarness;
  let answerWorker: (input: HarnessTurnInput) => Promise<HarnessTurnResult>;
  let answerUser: (input: HarnessTurnInput) => Promise<HarnessTurnResult>;

  beforeEach(async () => {
    crew = await makeCrewHarness();
    answerWorker = async () => ({ finalText: BOUNCE_ANSWER });
    answerUser = async () => ({ finalText: CAPTAIN_REPLY });
    const spy = spyOn(getHarnessAdapter("claude"), "runTurn");
    const runWorkerTurn = spy.getMockImplementation()!;
    spy.mockImplementation(async (input) => {
      if (input.prompt.includes(BOUNCE_PROMPT)) return answerWorker(input);
      return input.prompt.includes(CAPTAIN_PROMPT) ? answerUser(input) : runWorkerTurn(input);
    });
  });

  afterEach(() => crew.dispose());

  const summary = () => readAgentById(crew.db, crew.agent.id)?.lastSummary;
  const ask = (delegation: AgentDelegation, question = "Which port?") =>
    crew.run(crew.agents.askParentByDelegation(delegation.id, { question }));
  const bounceTurns = async () =>
    (await crew.turns()).filter((turn) => turn.userMessage.includes(BOUNCE_PROMPT));
  const captainIdle = () =>
    until(async () => (await crew.turns()).every((turn) => turn.status !== "running"));
  const planWithUser = async () => {
    await crew.run(crew.threads.sendTurn(crew.agent.primaryThreadId, { prompt: CAPTAIN_PROMPT }));
    await until(() => summary() === CAPTAIN_REPLY);
  };
  const recordTurnEvents = async () => {
    const turns: Array<ThreadTurn> = [];
    const bus = await crew.run(EventBus.EventBus);
    bus.subscribe((event: ServerPushEvent) => {
      if (event.kind === "turn.upserted") turns.push(event.turn);
    });
    return turns;
  };

  it("stores and emits the parent's answering turn as a bounce turn and returns its answer", async () => {
    await planWithUser();
    const emitted = await recordTurnEvents();
    const question = await ask(await crew.delegate("Server worker"));

    expect(question).toMatchObject({ status: "answered", answer: BOUNCE_ANSWER });
    const [turn] = await bounceTurns();
    expect(turn).toMatchObject({ origin: "bounce", status: "completed" });
    expect(crew.db.query("SELECT origin FROM turns WHERE id = ?").get(String(turn?.id))).toEqual({
      origin: "bounce",
    });
    const events = emitted.filter((event) => event.id === turn?.id);
    expect(events.map((event) => event.status)).toEqual(
      expect.arrayContaining(["running", "completed"]),
    );
    expect(events.every((event) => event.origin === "bounce")).toBe(true);
  });

  it("keeps the Captain's subtitle and project summary, then wakes the Captain as usual", async () => {
    await planWithUser();
    const worker = await crew.delegate("Server worker");
    await ask(worker);
    await captainIdle();
    expect(summary()).toBe(CAPTAIN_REPLY);
    expect(
      crew.db.query("SELECT last_message FROM projects WHERE id = ?").get(crew.project.id),
    ).not.toEqual({ last_message: BOUNCE_ANSWER });

    crew.finish("Server worker");
    await until(async () => (await crew.wakeups()).some((turn) => turn.status === "completed"));
    expect((await crew.turns()).map((turn) => turn.origin ?? "user")).toEqual([
      "user",
      "bounce",
      "system",
    ]);
    await until(() => summary() === "Ok.");
  });

  it("keeps the subtitle when the Captain answers with the tool and then ends the bounce turn", async () => {
    await planWithUser();
    const worker = await crew.delegate("Server worker");
    answerWorker = async () => {
      await until(() => crew.db.query(LINKED_QUESTION).get() !== null);
      await crew.run(
        crew.agents.answerDelegationQuestion(
          worker.id,
          crew.agent.primaryThreadId,
          "Explicit answer",
        ),
      );
      return { finalText: BOUNCE_ANSWER };
    };

    expect(await ask(worker)).toMatchObject({ status: "answered", answer: "Explicit answer" });
    await until(async () => (await bounceTurns())[0]?.status === "completed");
    await captainIdle();
    await Bun.sleep(20);
    expect(summary()).toBe(CAPTAIN_REPLY);
  });

  it("records a visible reply but not a bounce answer as the agent's summary", async () => {
    await planWithUser();
    await ask(await crew.delegate("Server worker"));
    const bus = await crew.run(EventBus.EventBus);
    const [turn] = await bounceTurns();
    recordAgentReply(crew.db, bus, turn!);
    expect(summary()).toBe(CAPTAIN_REPLY);
    recordAgentReply(crew.db, bus, { ...turn!, origin: "system" });
    expect(summary()).toBe(BOUNCE_ANSWER);
  });

  it("sends the worker its answer without the note, which the user's thread carries", async () => {
    await planWithUser();
    const emitted = await recordTurnEvents();
    answerWorker = async () => ({
      finalText: `${BOUNCE_ANSWER}\n\n<user_note>PR 12 is merged.</user_note>`,
    });

    const question = await ask(await crew.delegate("Server worker"));

    expect(question).toMatchObject({ status: "answered", answer: BOUNCE_ANSWER });
    expect((await bounceTurns())[0]).toMatchObject({
      origin: "bounce",
      userNote: "PR 12 is merged.",
    });
    expect(emitted.at(-1)?.userNote).toBe("PR 12 is merged.");
    await until(() => summary() === "PR 12 is merged.");
  });

  it("carries the note of a turn that answered the worker with the tool", async () => {
    await planWithUser();
    const worker = await crew.delegate("Server worker");
    answerWorker = async () => {
      await until(() => crew.db.query(LINKED_QUESTION).get() !== null);
      await crew.run(
        crew.agents.answerDelegationQuestion(worker.id, crew.agent.primaryThreadId, "Explicit"),
      );
      return { finalText: "Answered.\n<user_note>Main is red.</user_note>" };
    };

    expect(await ask(worker)).toMatchObject({ status: "answered", answer: "Explicit" });
    await until(async () => (await bounceTurns())[0]?.userNote === "Main is red.");
  });

  it("releases the worker without the note when the reply holds nothing else", async () => {
    await planWithUser();
    answerWorker = async () => ({ finalText: "<user_note>Main is red.</user_note>" });

    const question = await ask(await crew.delegate("Server worker"));

    expect(question.status).toBe("failed");
    expect(question.error).toContain("gave no answer");
    expect(JSON.stringify(question)).not.toContain("Main is red");
  });

  it("tells the lead how to reach the user from a question turn", async () => {
    await planWithUser();
    await ask(await crew.delegate("Server worker"));
    const prompt = (await bounceTurns())[0]?.userMessage;
    expect(prompt).toContain("<user_note>your message to the user</user_note>");
    expect(prompt).toContain("The user does not see this reply");
  });

  it("reads legacy system turns linked to a worker question as bounce turns", async () => {
    await planWithUser();
    await ask(await crew.delegate("Server worker"));
    crew.finish("Server worker");
    await until(async () => (await crew.wakeups()).some((turn) => turn.status === "completed"));
    crew.db.exec("UPDATE turns SET origin = 'system' WHERE origin = 'bounce'");

    const turns = await crew.turns();
    expect(turns.map((turn) => turn.origin ?? "user")).toEqual(["user", "bounce", "system"]);
    const { thread } = await crew.run(crew.threads.getDetail(crew.agent.primaryThreadId));
    expect(readTurnsForThread(crew.db, thread).map((turn) => turn.origin ?? "user")).toEqual([
      "user",
      "bounce",
      "system",
    ]);
    expect(readTurnById(crew.db, String(turns[1]?.id), thread.modelSelection)?.origin).toBe(
      "bounce",
    );
  });

  it("waits for the Captain's running turn instead of steering it", async () => {
    const reply = Promise.withResolvers<HarnessTurnResult>();
    answerUser = () => reply.promise;
    const worker = await crew.delegate("Server worker");
    await crew.run(crew.threads.sendTurn(crew.agent.primaryThreadId, { prompt: CAPTAIN_PROMPT }));
    const rejected = await crew.run(
      crew.threads
        .dispatchTurn(crew.agent.primaryThreadId, { prompt: "Answer" }, { origin: "bounce" })
        .pipe(Effect.flip),
    );
    expect(rejected.message).toContain("already has a turn running");

    const answered = ask(worker);
    await Bun.sleep(30);
    expect(await bounceTurns()).toHaveLength(0);
    reply.resolve({ finalText: CAPTAIN_REPLY });
    expect(await answered).toMatchObject({ status: "answered", answer: BOUNCE_ANSWER });
    expect((await crew.turns())[0]).toMatchObject({
      status: "completed",
      assistantMessage: CAPTAIN_REPLY,
    });
  });

  it("leaves a result first carried by a bounce turn due for the Captain's wakeup", async () => {
    await planWithUser();
    const first = await crew.delegate("First worker");
    const second = await crew.delegate("Second worker");
    crew.finish("First worker");
    await until(() => crew.active() === 1);
    await ask(second);
    await captainIdle();
    const notifiedAt = (id: string) =>
      crew.workers().find((worker) => worker.id === id)?.parentNotifiedAt;
    expect(notifiedAt(first.id)).toBeUndefined();

    crew.finish("Second worker");
    await until(() => notifiedAt(first.id) !== undefined && notifiedAt(second.id) !== undefined);
    expect(await crew.wakeups()).toHaveLength(1);
  });
});
