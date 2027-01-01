import type { Database } from "bun:sqlite";
import { QuotaHandoff } from "@scuttle/contracts";
import * as Schema from "effect/Schema";

const decodeHandoff = Schema.decodeUnknownOption(Schema.fromJsonString(QuotaHandoff));

export const insertQuotaHandoff = (db: Database, handoff: QuotaHandoff): void => {
  db.query(
    "INSERT INTO quota_handoffs (id, thread_id, created_at, handoff_json) VALUES (?, ?, ?, ?)",
  ).run(handoff.id, handoff.threadId, handoff.createdAt, JSON.stringify(handoff));
};

/** Newest first. */
export const listQuotaHandoffs = (db: Database, threadId: string): ReadonlyArray<QuotaHandoff> =>
  db
    .query<{ readonly handoff_json: string }, [string]>(
      "SELECT handoff_json FROM quota_handoffs WHERE thread_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 50",
    )
    .all(threadId)
    .flatMap((row) => {
      const decoded = decodeHandoff(row.handoff_json);
      return decoded._tag === "Some" ? [decoded.value] : [];
    });
