import { ApprovalId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";

const ThreadStatusIdle = Schema.Struct({
  kind: Schema.Literals(["idle"]),
});

const ThreadStatusRunning = Schema.Struct({
  kind: Schema.Literals(["running"]),
  startedAt: Schema.String,
  phase: Schema.Literals(["thinking", "working"]),
});

const ThreadStatusNeedsInput = Schema.Struct({
  kind: Schema.Literals(["needs-input"]),
  approvalId: ApprovalId,
  /** The turn that asked has ended, so the thread is free to run the next one. */
  turnEnded: Schema.optionalKey(Schema.Boolean),
});

const ThreadStatusError = Schema.Struct({
  kind: Schema.Literals(["error"]),
  message: Schema.String,
});

export const ThreadStatus = Schema.Union([
  ThreadStatusIdle,
  ThreadStatusRunning,
  ThreadStatusNeedsInput,
  ThreadStatusError,
]);
export type ThreadStatus = typeof ThreadStatus.Type;
