import {
  type MoveAgentEnvironmentResult,
  MoveAgentEnvironmentResult as MoveAgentEnvironmentResultSchema,
  type MoveEnvironmentInput,
  type MoveThreadEnvironmentResult,
  MoveThreadEnvironmentResult as MoveThreadEnvironmentResultSchema,
  type QueueEnvironmentMoveInput,
  type QueueEnvironmentMoveResult,
  QueueEnvironmentMoveResult as QueueEnvironmentMoveResultSchema,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { lazyDecode, postJson, requestJsonSync } from "./httpHelpers.ts";

const decodeThreadMove = lazyDecode(MoveThreadEnvironmentResultSchema);
const decodeAgentMove = lazyDecode(MoveAgentEnvironmentResultSchema);
const decodeQueuedMove = lazyDecode(QueueEnvironmentMoveResultSchema);

export interface ScuttleEnvironmentApi {
  readonly moveThread: (
    threadId: string,
    input: MoveEnvironmentInput,
  ) => Promise<MoveThreadEnvironmentResult>;
  readonly moveAgent: (
    agentId: string,
    input: MoveEnvironmentInput,
  ) => Promise<MoveAgentEnvironmentResult>;
  /** Moves an idle thread now, or queues the move until its running turn ends. */
  readonly queueThreadMove: (
    threadId: string,
    input: QueueEnvironmentMoveInput,
  ) => Promise<QueueEnvironmentMoveResult>;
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
  queueThreadMove: (threadId, input) =>
    Effect.runPromise(
      requestJsonSync(
        baseUrl,
        `/api/threads/${encodeURIComponent(threadId)}/environment-move`,
        postJson(input),
        decodeQueuedMove,
      ),
    ),
});
