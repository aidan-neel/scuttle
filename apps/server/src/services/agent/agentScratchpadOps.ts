import type { Database } from "bun:sqlite";
import type { Agent, WriteScratchpadInput } from "@scuttle/contracts";
import type { AgentId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { markScratchpadSeen, readScratchpad, writeScratchpad } from "./agentScratchpadStore.ts";
import type { AgentServiceError } from "./errors.ts";

export const makeAgentScratchpadOps = (deps: {
  readonly db: Database;
  readonly requireAgent: (agentId: AgentId) => Effect.Effect<Agent, AgentServiceError>;
}) => {
  const { db, requireAgent } = deps;

  const read = Effect.fn("AgentService.readScratchpad")(function* (agentId: AgentId) {
    yield* requireAgent(agentId);
    return readScratchpad(db, agentId);
  });

  const write = Effect.fn("AgentService.writeScratchpad")(function* (
    agentId: AgentId,
    input: WriteScratchpadInput,
    writtenFromThreadId?: ThreadId,
  ) {
    const agent = yield* requireAgent(agentId);
    const pad = writeScratchpad(db, agentId, input, new Date().toISOString());
    if (writtenFromThreadId === agent.primaryThreadId)
      markScratchpadSeen(db, agent.primaryThreadId, pad);
    return pad;
  });

  return { read, write };
};
