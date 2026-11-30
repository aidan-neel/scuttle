import { expect, it } from "bun:test";
import { AgentDelegationQuestionId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { makeAgentBounceDispatcher } from "../../src/services/agent/agentBounceDispatcher.ts";
import { insertQuestion } from "../../src/services/agent/agentQuestionStore.ts";
import { AgentServiceError } from "../../src/services/agent/errors.ts";
import { makeCrewHarness } from "../support/crewHarness.ts";

const FREEZE_CALLS = 200;

it("a worker's question that finds its parent busy leaves the server responsive", async () => {
  const crew = await makeCrewHarness();
  const worker = await crew.delegate("One");
  const id = AgentDelegationQuestionId.make("question");
  insertQuestion(crew.db, {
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
  let disposed = false;
  let calls = 0;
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

  triggerPump(crew.agent.primaryThreadId);
  await Bun.sleep(250);
  disposed = true;
  expect(calls).toBeGreaterThan(1);
  expect(calls).toBeLessThan(20);
  await crew.dispose();
});
