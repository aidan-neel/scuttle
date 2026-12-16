import type { Database } from "bun:sqlite";
import { EnvironmentId, HandoffQueuedMessage } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { SqliteDatabase } from "../../../persistence/Sqlite.ts";
import { enqueueHandoff } from "./remoteOutbox.ts";

const PendingHandoff = Schema.Struct({
  remoteThreadId: Schema.optionalKey(ThreadId),
  queued: Schema.Array(HandoffQueuedMessage),
});

const decodeRequest = Schema.decodeUnknownSync(
  Schema.Struct({
    request_id: Schema.String,
    environment_id: EnvironmentId,
    payload_json: Schema.fromJsonString(PendingHandoff),
    bound_id: Schema.NullOr(ThreadId),
  }),
);

export const startHandoff = (
  db: Database,
  requestId: string,
  environmentId: EnvironmentId,
  threadId: ThreadId,
  queued: ReadonlyArray<HandoffQueuedMessage>,
) => {
  db.query(`INSERT INTO remote_requests
    (request_id, kind, environment_id, source_thread_id, payload_json, created_at)
    VALUES (?, 'handoff', ?, ?, ?, ?)`).run(
    requestId,
    environmentId,
    threadId,
    JSON.stringify({ queued }),
    new Date().toISOString(),
  );
};

export const recordImport = (
  db: Database,
  requestId: string,
  remoteThreadId: ThreadId,
  queued: ReadonlyArray<HandoffQueuedMessage>,
) => {
  db.query(
    "UPDATE remote_requests SET payload_json = ? WHERE kind = 'handoff' AND request_id = ?",
  ).run(JSON.stringify({ remoteThreadId, queued }), requestId);
};

export const forgetHandoff = (db: Database, requestId: string) => {
  db.query("DELETE FROM remote_requests WHERE kind = 'handoff' AND request_id = ?").run(requestId);
};

export const recoverHandoffs = Effect.fn("HandoffRecovery.recover")(function* () {
  const { db } = yield* SqliteDatabase;
  db.transaction(() => {
    const rows = db
      .query(`SELECT r.request_id, r.environment_id, r.payload_json, t.remote_thread_id AS bound_id
      FROM remote_requests r LEFT JOIN threads t
        ON t.id = r.source_thread_id AND t.environment_id = r.environment_id
      WHERE r.kind = 'handoff'`)
      .all();

    for (const row of rows) {
      const request = decodeRequest(row);
      const { remoteThreadId, queued } = request.payload_json;
      if (remoteThreadId) {
        const bound = request.bound_id === remoteThreadId;
        enqueueHandoff(db, request.environment_id, remoteThreadId, bound ? queued : null);
      }

      forgetHandoff(db, request.request_id);
    }
  })();
});
