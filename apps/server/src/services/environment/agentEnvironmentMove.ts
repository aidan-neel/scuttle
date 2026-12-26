import type { Database } from "bun:sqlite";
import type { MoveAgentEnvironmentResult, MoveEnvironmentInput } from "@scuttle/contracts";
import type { AgentId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { readAgentById } from "../agent/agentStore.ts";
import type { ThreadServiceShape } from "../threadServiceTypes.ts";
import { EnvironmentMoveError } from "./threadEnvironmentMove.ts";

/** A bot runs where its primary thread runs, so moving the bot moves that thread. */
export const makeAgentEnvironmentMove = (deps: {
  readonly db: Database;
  readonly threads: Pick<ThreadServiceShape, "moveEnvironment">;
}) =>
  Effect.fn("AgentService.moveEnvironment")(function* (
    agentId: AgentId,
    input: MoveEnvironmentInput,
  ) {
    const agent = readAgentById(deps.db, agentId);
    if (agent === null) {
      return yield* new EnvironmentMoveError({
        reason: "not-found",
        detail: `Agent "${agentId}" was not found.`,
      });
    }

    if (agent.kind === "orchestrator") {
      return yield* new EnvironmentMoveError({
        reason: "invalid",
        detail: `${agent.name} stays on this machine and orchestrates across all linked environments.`,
      });
    }
    const { thread, handoff } = yield* deps.threads.moveEnvironment(agent.primaryThreadId, input);

    return {
      agent: readAgentById(deps.db, agentId) ?? agent,
      thread,
      handoff,
    } satisfies MoveAgentEnvironmentResult;
  });
