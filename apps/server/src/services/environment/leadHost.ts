import type { Database } from "bun:sqlite";
import { EnvironmentBinding } from "@scuttle/contracts";
import * as Schema from "effect/Schema";

const decodeBinding = Schema.decodeUnknownSync(EnvironmentBinding);

/** The machine a thread moved to, or null while it is active on this one. */
export const readLeadHost = (
  db: Database,
  threadId: string | null | undefined,
): EnvironmentBinding | null => {
  if (!threadId) return null;
  const row = db
    .query<{ id: string; name: string | null }, [string]>(
      `SELECT environment_id AS id, environment_name AS name FROM threads
       WHERE id = ? AND environment_id IS NOT NULL AND remote_thread_id IS NOT NULL`,
    )
    .get(threadId);

  return row && decodeBinding({ id: row.id, name: row.name ?? row.id });
};

/**
 * Leaves out rows whose thread moved to another machine. They stay as this machine last had them,
 * in case the move is undone, but only the thread's own machine acts on them.
 */
export const threadIsHere = (column: string) =>
  `NOT EXISTS (SELECT 1 FROM threads host WHERE host.id = ${column}
     AND host.environment_id IS NOT NULL AND host.remote_thread_id IS NOT NULL)`;
