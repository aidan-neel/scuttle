import type { Database } from "bun:sqlite";
import * as C from "@scuttle/contracts";
import * as Schema from "effect/Schema";

type StaleSync = Extract<C.RemoteSyncState, { kind: "stale" }>;

const decodeMirror = Schema.decodeUnknownSync(
  Schema.Struct({
    sync: Schema.fromJsonString(C.RemoteSyncState),
    approvals: Schema.fromJsonString(Schema.Array(C.PendingApproval)),
    remoteThread: Schema.NullOr(Schema.fromJsonString(C.Thread)),
    lastSyncedAt: Schema.NullOr(Schema.String),
  }),
);

export const readRemoteMirror = (db: Database, delegationId: string) => {
  const row = db
    .query(`SELECT sync_json AS sync, approvals_json AS approvals,
    thread_json AS remoteThread, last_synced_at AS lastSyncedAt
    FROM remote_delegation_mirror WHERE delegation_id = ?`)
    .get(delegationId);

  return row ? decodeMirror(row) : null;
};

/**
 * A machine that kept a moved lead's workers connects to this one by itself, so a failed request
 * means that it is away, whatever the direct route would need.
 */
export const describeUnreachable = (
  db: Database,
  { id, name }: C.EnvironmentBinding,
  failure: Pick<StaleSync, "reason" | "message">,
): Pick<StaleSync, "reason" | "message"> => {
  if (!["signed-out", "not-linked", "offline"].includes(failure.reason)) return failure;
  const keptWorkers = db
    .query(
      `SELECT 1 FROM remote_delegation_mirror m
       JOIN thread_environment_handoffs h ON h.id = m.request_id
       JOIN agent_delegations d ON d.id = m.delegation_id WHERE d.environment_id = ?`,
    )
    .get(id);

  return keptWorkers
    ? {
        reason: "offline",
        message: `${name} isn't connected right now. Its workers may still be running.`,
      }
    : failure;
};
