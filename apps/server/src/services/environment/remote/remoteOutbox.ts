import type { Database } from "bun:sqlite";
import { EnvironmentId } from "@scuttle/contracts";
import { AgentDelegationId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { RemoteEnvironmentClient } from "./RemoteEnvironmentClient.ts";

const OutboxEntry = Schema.Struct({
  id: Schema.String,
  environment_id: EnvironmentId,
  remote_id: Schema.String,
  attempts: Schema.Number,
});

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

const delays = [2, 5, 15, 30, 60, 120, 240];
const decodeEntry = Schema.decodeUnknownSync(OutboxEntry);

export const drainRemoteOutbox = Effect.fn("RemoteOutbox.drain")(function* (
  db: Database,
  client: Client,
) {
  const due = db
    .query(
      "SELECT * FROM remote_outbox WHERE kind = 'cancel' AND next_attempt_at <= ? ORDER BY next_attempt_at LIMIT 100",
    )
    .all(new Date().toISOString())
    .map((row) => decodeEntry(row));

  yield* Effect.forEach(
    due,
    (row) =>
      Effect.gen(function* () {
        const result = yield* client
          .cancelInboundDelegation(row.environment_id, AgentDelegationId.make(row.remote_id))
          .pipe(Effect.result);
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
