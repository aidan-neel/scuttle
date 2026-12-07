import {
  type MoveAgentEnvironmentResult,
  MoveAgentEnvironmentResult as MoveAgentEnvironmentResultSchema,
  type MoveEnvironmentInput,
  type MoveThreadEnvironmentResult,
  MoveThreadEnvironmentResult as MoveThreadEnvironmentResultSchema,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { lazyDecode, postJson, requestJsonSync } from "./httpHelpers.ts";

const decodeThreadMove = lazyDecode(MoveThreadEnvironmentResultSchema);
const decodeAgentMove = lazyDecode(MoveAgentEnvironmentResultSchema);

export interface ScuttleEnvironmentApi {
  readonly moveThread: (
    threadId: string,
    input: MoveEnvironmentInput,
  ) => Promise<MoveThreadEnvironmentResult>;
  readonly moveAgent: (
    agentId: string,
    input: MoveEnvironmentInput,
  ) => Promise<MoveAgentEnvironmentResult>;
}

export const createScuttleEnvironmentApi = (baseUrl?: string): ScuttleEnvironmentApi => ({
  moveThread: (threadId, input) =>
    Effect.runPromise(
      requestJsonSync(
        baseUrl,
        `/api/threads/${encodeURIComponent(threadId)}/handoff-environment`,
        postJson(input),
        decodeThreadMove,
      ),
    ),
  moveAgent: (agentId, input) =>
    Effect.runPromise(
      requestJsonSync(
        baseUrl,
        `/api/agents/${encodeURIComponent(agentId)}/handoff-environment`,
        postJson(input),
        decodeAgentMove,
      ),
    ),
});
