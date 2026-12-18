import type { Database } from "bun:sqlite";
import { EnvironmentId, HandoffQueuedMessage } from "@scuttle/contracts";
import { AgentDelegationId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { RemoteEnvironmentClient } from "./RemoteEnvironmentClient.ts";

const OutboxEntry = Schema.Struct({
  id: Schema.String,
  environment_id: EnvironmentId,
  kind: Schema.Literals(["cancel", "handoff-complete", "handoff-abort"]),
  remote_id: Schema.String,
  attempts: Schema.Number,
  payload_json: Schema.NullOr(
    Schema.fromJsonString(Schema.Struct({ queued: Schema.Array(HandoffQueuedMessage) })),
  ),
});

type Entry = typeof OutboxEntry.Type;
type Client = RemoteEnvironmentClient["Service"];

const wakeups = new WeakMap<Database, () => void>();

export const onOutboxEnqueue = (db: Database, wake: () => void) => {
  wakeups.set(db, wake);
  return () => wakeups.delete(db);
};

export const outboxDelay = (db: Database, now = Date.now()) => {
  const row = db
    .query<{ next_attempt_at: string }, []>(
      "SELECT next_attempt_at FROM remote_outbox ORDER BY next_attempt_at LIMIT 1",
    )
    .get();
  return row
    ? Math.min(30_000, Math.max(1000, Date.parse(row.next_attempt_at) - now || 0))
    : 30_000;
};

export const enqueueRemoteCancel = (
  db: Database,
  environmentId: EnvironmentId,
  remoteId: AgentDelegationId,
) => {
  const now = new Date().toISOString();
  db.query(`INSERT OR IGNORE INTO remote_outbox
    (id, environment_id, kind, remote_id, next_attempt_at, created_at)
    VALUES (?, ?, 'cancel', ?, ?, ?)`).run(crypto.randomUUID(), environmentId, remoteId, now, now);
  wakeups.get(db)?.();
};

export const enqueueHandoff = (
  db: Database,
  environmentId: EnvironmentId,
  remoteId: ThreadId,
  queued: ReadonlyArray<HandoffQueuedMessage> | null,
) => {
  const now = new Date().toISOString();
  const kind = queued === null ? "handoff-abort" : "handoff-complete";
  const payload = queued === null ? null : JSON.stringify({ queued });
  db.query(`INSERT INTO remote_outbox
    (id, environment_id, kind, remote_id, payload_json, next_attempt_at, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(environment_id, kind, remote_id) DO UPDATE SET payload_json = excluded.payload_json`).run(
    crypto.randomUUID(),
    environmentId,
    kind,
    remoteId,
    payload,
    now,
    now,
  );
  wakeups.get(db)?.();
};

const deliver = (client: Client, row: Entry) => {
  const { environment_id: env, remote_id: id } = row;
  switch (row.kind) {
    case "cancel":
      return client.cancelInboundDelegation(env, AgentDelegationId.make(id)).pipe(Effect.asVoid);
    case "handoff-complete":
      return client.completeHandoff(env, ThreadId.make(id), row.payload_json?.queued ?? []);
    case "handoff-abort":
      return client.abortHandoff(env, ThreadId.make(id));
  }
};

const delays = [2, 5, 15, 30, 60, 120, 240];
const decodeEntry = Schema.decodeUnknownSync(OutboxEntry);

export const drainRemoteOutbox = Effect.fn("RemoteOutbox.drain")(function* (
  db: Database,
  client: Client,
) {
  const due = db
    .query(
      "SELECT * FROM remote_outbox WHERE next_attempt_at <= ? ORDER BY next_attempt_at LIMIT 100",
    )
    .all(new Date().toISOString())
    .map((row) => decodeEntry(row));

  yield* Effect.forEach(
    due,
    (row) =>
      Effect.gen(function* () {
        const result = yield* deliver(client, row).pipe(Effect.result);
        if (result._tag === "Success" || result.failure.status === 404) {
          db.query("DELETE FROM remote_outbox WHERE id = ?").run(row.id);
          return;
        }

        const next = Date.now() + 1000 * (delays[row.attempts] ?? 300);
        db.query(`UPDATE remote_outbox SET attempts = attempts + 1, last_error = ?,
      next_attempt_at = ? WHERE id = ?`).run(
          result.failure.message,
          new Date(next).toISOString(),
          row.id,
        );
      }),
    { concurrency: 4, discard: true },
  );
});
