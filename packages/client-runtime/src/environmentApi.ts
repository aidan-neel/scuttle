import {
  EnvironmentMovePreview,
  type QueueEnvironmentMoveInput,
  type QueueEnvironmentMoveResult,
  QueueEnvironmentMoveResult as QueueEnvironmentMoveResultSchema,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { lazyDecode, postJson, requestJsonSync } from "./httpHelpers.ts";

const decodeMove = lazyDecode(QueueEnvironmentMoveResultSchema);
const decodePreview = lazyDecode(EnvironmentMovePreview);

const movePath = (threadId: string) =>
  `/api/threads/${encodeURIComponent(threadId)}/environment-move`;

export interface ScuttleEnvironmentApi {
  readonly previewMove: (threadId: string, signal?: AbortSignal) => Promise<EnvironmentMovePreview>;
  /** Moves an idle thread now, or queues the move until its running turn ends. */
  readonly moveThread: (
    threadId: string,
    input: QueueEnvironmentMoveInput,
  ) => Promise<QueueEnvironmentMoveResult>;
}

export const createScuttleEnvironmentApi = (baseUrl?: string): ScuttleEnvironmentApi => ({
  previewMove: (threadId, signal) =>
    Effect.runPromise(
      requestJsonSync(baseUrl, movePath(threadId), signal ? { signal } : undefined, decodePreview),
    ),
  moveThread: (threadId, input) =>
    Effect.runPromise(requestJsonSync(baseUrl, movePath(threadId), postJson(input), decodeMove)),
});
