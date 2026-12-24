import type { Database } from "bun:sqlite";
import { QueueReason, SendTurnInput, type WorkerQueue } from "@scuttle/contracts";
import * as Schema from "effect/Schema";

const Dispatch = Schema.Struct({
  turn: SendTurnInput,
  automated: Schema.Boolean,
  checkout: Schema.NullOr(
    Schema.Struct({
      base: Schema.String,
      requireBase: Schema.optionalKey(Schema.Boolean),
      head: Schema.optionalKey(Schema.String),
    }),
  ),
});
export type Dispatch = typeof Dispatch.Type;
const decode = Schema.decodeUnknownSync(Schema.fromJsonString(Dispatch));
const reason = Schema.decodeUnknownSync(QueueReason);

export const saveDispatch = (db: Database, id: string, why: QueueReason, dispatch: Dispatch) =>
  db
    .query("UPDATE agent_delegations SET dispatch_json=?, queue_reason=? WHERE id=?")
    .run(JSON.stringify(dispatch), why, id);

export const readDispatch = (db: Database, id: string) => {
  const row = db
    .query<{ dispatch_json: string | null }, [string]>(
      "SELECT dispatch_json FROM agent_delegations WHERE id=?",
    )
    .get(id);
  return row?.dispatch_json ? decode(row.dispatch_json) : null;
};

export const clearDispatch = (db: Database, id: string, fallback = false) =>
  db
    .query("UPDATE agent_delegations SET dispatch_json=NULL, queue_reason=? WHERE id=?")
    .run(fallback ? "fallback" : null, id);

export const queueDetails = (
  db: Database,
  id: string,
): { queue?: WorkerQueue; pressureOverride?: string } => {
  const row = db
    .query<
      { queue_reason: string | null; status: string; position: number },
      [string]
    >(`SELECT q.status,q.queue_reason,
 CASE WHEN q.status='queued' THEN (SELECT count(*) FROM agent_delegations WHERE environment_id IS NULL AND status='queued' AND rowid<=q.rowid) END position
 FROM agent_delegations q WHERE q.id=? AND q.environment_id IS NULL`)
    .get(id);
  if (row?.status === "queued")
    return {
      queue: {
        position: row.position,
        reason: reason(
          row.queue_reason === "fallback" ? "restart" : (row.queue_reason ?? "restart"),
        ),
      },
    };
  return row?.queue_reason === "fallback"
    ? {
        pressureOverride:
          "Started one worker after 2 minutes at critical pressure with no running workers.",
      }
    : {};
};
