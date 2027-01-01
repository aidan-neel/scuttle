import type { Database } from "bun:sqlite";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export class CaptainError extends Schema.TaggedError<CaptainError>()("CaptainError", {
  detail: Schema.String,
}) {
  override get message() {
    return this.detail;
  }
}

export function invalid(detail: string): never {
  throw new CaptainError({ detail });
}

export const attempt = <T>(run: () => T) =>
  Effect.try({
    try: run,
    catch: (cause) =>
      cause instanceof CaptainError
        ? cause
        : new CaptainError({
            detail: cause instanceof Error ? cause.message : "Database operation failed.",
          }),
  });

export const captainOf = (db: Database, id: ThreadId) => {
  const row = db
    .query<{ owner: string | null }, [string]>(`
    SELECT coalesce(c.thread_id,t.captain_thread_id) AS owner FROM threads t
    LEFT JOIN thread_captains c ON c.thread_id=t.id WHERE t.id=?`)
    .get(id);
  if (!row) invalid("Thread not found.");
  return row.owner ? ThreadId.make(row.owner) : null;
};

export const openWatch = `coalesce(json_extract(last_snapshot_json,'$.state')='open',
  status IN ('watching','open','error'))`;
