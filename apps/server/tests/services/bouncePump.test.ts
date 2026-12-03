import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { AgentDelegationQuestionId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { makeAgentBounceDispatcher } from "../../src/services/agent/agentBounceDispatcher.ts";
import { insertThreadQuestion } from "../../src/services/agent/agentWorkStore.ts";
import { AgentServiceError } from "../../src/services/agent/errors.ts";
import { type CrewHarness, makeCrewHarness } from "../support/crewHarness.ts";

const FREEZE_CALLS = 200;

describe("a worker's question that finds its parent busy", () => {
  let crew: CrewHarness;
  let disposed = false;
  let calls = 0;
  beforeEach(async () => {
    crew = await makeCrewHarness();
    disposed = false;
    calls = 0;
  });
  afterEach(async () => {
    disposed = true;
    await crew.dispose();
  });

  const makeBusyPump = async () => {
    const worker = await crew.delegate("One");
    const id = AgentDelegationQuestionId.make("question");
    insertThreadQuestion(crew.db, {
      id,
      delegationId: worker.id,
      agentId: crew.agent.id,
      childThreadId: worker.childThreadId,
      parentThreadId: crew.agent.primaryThreadId,
      kind: "missing_context",
      question: "Which branch?",
      status: "pending",
      bounceNumber: 1,
      createdAt: new Date().toISOString(),
    });
    const busy = new AgentServiceError({
      reason: "rejected",
      detail: "This thread already has a turn running.",
    });
    const { triggerPump } = makeAgentBounceDispatcher({
      db: crew.db,
      eventBus: crew.eventBus,
      queues: new Map([[crew.agent.primaryThreadId, [id]]]),
      activeParentTurns: new Map(),
      isDisposed: () => disposed,
      removeFromQueue: () => undefined,
      interruptTurn: () => undefined,
      sendThreadTurn: () => {
        calls += 1;
        // Without this, a pump that never yields would hang the test run.
        return calls < FREEZE_CALLS ? Effect.fail(busy) : Effect.never;
      },
      settlePendingQuestion: () => null,
      settleParentTurnQuestion: () => undefined,
    });
    return () => triggerPump(crew.agent.primaryThreadId);
  };

  it("leaves the server responsive", async () => {
    const pump = await makeBusyPump();
    pump();
    await Bun.sleep(250);
    expect(calls).toBeGreaterThan(1);
    expect(calls).toBeLessThan(20);
  });

  it("keeps one retry pending however often it is asked to go", async () => {
    const pump = await makeBusyPump();
    for (let i = 0; i < 10; i += 1) {
      pump();
      await Bun.sleep(5);
    }
    const before = calls;
    await Bun.sleep(250);
    expect(calls - before).toBeGreaterThan(0);
    expect(calls - before).toBeLessThan(12);
  });
});
