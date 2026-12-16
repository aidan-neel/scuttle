import { AgentDelegationId, ThreadId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { EnvironmentBinding } from "./environment.ts";

export const RemoteFailureReason = Schema.Literals([
  "signed-out",
  "not-linked",
  "offline",
  "outdated",
  "timeout",
  "rejected",
  "too-large",
]);
export type RemoteFailureReason = typeof RemoteFailureReason.Type;

export const RemoteSyncState = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("live"), at: Schema.String }),
  Schema.Struct({
    kind: Schema.Literal("stale"),
    at: Schema.NullOr(Schema.String),
    reason: RemoteFailureReason,
    message: Schema.String,
  }),
]);
export type RemoteSyncState = typeof RemoteSyncState.Type;

export const RemoteWorkerRef = Schema.Struct({
  environment: EnvironmentBinding,
  threadId: ThreadId,
  delegationId: AgentDelegationId,
  sync: RemoteSyncState,
});
export type RemoteWorkerRef = typeof RemoteWorkerRef.Type;
