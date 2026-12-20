import type { Database } from "bun:sqlite";
import type { Agent } from "@scuttle/contracts";
import type { AgentId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { readAgentById } from "./agentStore.ts";
import { readAgentTokens } from "./agentTokens.ts";
import { listDelegations } from "./agentWorkStore.ts";
import { AgentServiceError } from "./errors.ts";

export const makeAgentQueries = (db: Database) => {
  const requireAgent = (agentId: AgentId): Effect.Effect<Agent, AgentServiceError> =>
    Effect.sync(() => readAgentById(db, agentId)).pipe(
      Effect.flatMap((agent) =>
        agent !== null
          ? Effect.succeed(agent)
          : Effect.fail(
              new AgentServiceError({
                reason: "not-found",
                detail: `Agent "${agentId}" was not found.`,
              }),
            ),
      ),
    );

  return {
    requireAgent,
    getTokens: Effect.fn("AgentService.getTokens")(function* (agentId: AgentId) {
      const agent = yield* requireAgent(agentId);
      return readAgentTokens(db, agent.primaryThreadId);
    }),
    listDelegations: (agentId: AgentId) =>
      requireAgent(agentId).pipe(Effect.map((agent) => listDelegations(db, agent.id))),
  };
};
