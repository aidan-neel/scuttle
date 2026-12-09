import * as Schema from "effect/Schema";
import { EnvironmentHandoff } from "./environment.ts";
import { Thread } from "./thread.ts";

export const MoveThreadEnvironmentResult = Schema.Struct({
  thread: Thread,
  handoff: EnvironmentHandoff,
});
export type MoveThreadEnvironmentResult = typeof MoveThreadEnvironmentResult.Type;

/** What picking a machine did: moved an idle thread, or queued or cancelled a move behind a turn. */
export const QueueEnvironmentMoveResult = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("moved"), thread: Thread, handoff: EnvironmentHandoff }),
  Schema.Struct({ kind: Schema.Literal("queued"), thread: Thread }),
  Schema.Struct({ kind: Schema.Literal("cancelled"), thread: Thread }),
  Schema.Struct({ kind: Schema.Literal("unchanged"), thread: Thread }),
]);
export type QueueEnvironmentMoveResult = typeof QueueEnvironmentMoveResult.Type;
