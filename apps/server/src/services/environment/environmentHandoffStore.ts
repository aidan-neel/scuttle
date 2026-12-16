import type { Database } from "bun:sqlite";
import {
  type EnvironmentBinding,
  type EnvironmentHandoff,
  EnvironmentHandoffId,
} from "@scuttle/contracts";
import { ThreadId, TurnId } from "@scuttle/shared/ids";
import { readEnvironmentBinding } from "./environmentRows.ts";

interface HandoffRow {
  readonly id: string;
  readonly thread_id: string;
  readonly after_turn_id: string | null;
  readonly from_environment_id: string | null;
  readonly from_environment_name: string | null;
  readonly to_environment_id: string | null;
  readonly to_environment_name: string | null;
  readonly from_cwd: string;
  readonly to_cwd: string;
  readonly summary: string;
  readonly created_at: string;
}

const rowToHandoff = (row: HandoffRow): EnvironmentHandoff => ({
  id: EnvironmentHandoffId.make(row.id),
  threadId: ThreadId.make(row.thread_id),
  afterTurnId: row.after_turn_id === null ? null : TurnId.make(row.after_turn_id),
  from: readEnvironmentBinding({
    environment_id: row.from_environment_id,
    environment_name: row.from_environment_name,
  }),
  to: readEnvironmentBinding({
    environment_id: row.to_environment_id,
    environment_name: row.to_environment_name,
  }),
  fromCwd: row.from_cwd,
  toCwd: row.to_cwd,
  summary: row.summary,
  createdAt: row.created_at,
});

export const listEnvironmentHandoffs = (
  db: Database,
  threadId: string,
): ReadonlyArray<EnvironmentHandoff> =>
  db
    .query<HandoffRow, [string]>(
      "SELECT * FROM thread_environment_handoffs WHERE thread_id = ? ORDER BY created_at ASC",
    )
    .all(threadId)
    .map(rowToHandoff);

export const readLastTurnId = (db: Database, threadId: string): TurnId | null => {
  const row = db
    .query<{ readonly id: string }, [string]>(
      "SELECT id FROM turns WHERE thread_id = ? ORDER BY seq DESC LIMIT 1",
    )
    .get(threadId);

  return row ? TurnId.make(row.id) : null;
};

export const insertEnvironmentHandoff = (
  db: Database,
  input: {
    readonly id?: EnvironmentHandoffId;
    readonly threadId: ThreadId;
    readonly afterTurnId: TurnId | null;
    readonly from: EnvironmentBinding | null;
    readonly to: EnvironmentBinding | null;
    readonly fromCwd: string;
    readonly toCwd: string;
    readonly summary: string;
    readonly createdAt: string;
  },
): EnvironmentHandoff => {
  const handoff: EnvironmentHandoff = {
    ...input,
    id: input.id ?? EnvironmentHandoffId.make(crypto.randomUUID()),
  };
  db.prepare(
    `INSERT INTO thread_environment_handoffs
       (id, thread_id, after_turn_id, from_environment_id, from_environment_name, to_environment_id,
        to_environment_name, from_cwd, to_cwd, summary, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    handoff.id,
    handoff.threadId,
    handoff.afterTurnId,
    handoff.from?.id ?? null,
    handoff.from?.name ?? null,
    handoff.to?.id ?? null,
    handoff.to?.name ?? null,
    handoff.fromCwd,
    handoff.toCwd,
    handoff.summary,
    handoff.createdAt,
  );

  return handoff;
};
