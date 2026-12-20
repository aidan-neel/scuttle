import type { Database } from "bun:sqlite";
import { InboundDelegationWarning } from "@scuttle/contracts";
import * as Schema from "effect/Schema";

const WorktreeStart = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("preparing") }),
  Schema.Struct({
    kind: Schema.Literal("ready"),
    warnings: Schema.Array(InboundDelegationWarning),
  }),
]);
export const decodeWorktreeStart = Schema.decodeUnknownSync(Schema.fromJsonString(WorktreeStart));

export const readWorktreeStart = (db: Database, id: string) => {
  const row = db
    .query<{ worktree_start_json: string | null }, [string]>(
      "SELECT worktree_start_json FROM agent_delegations WHERE id = ?",
    )
    .get(id);
  return row?.worktree_start_json ? decodeWorktreeStart(row.worktree_start_json) : null;
};

export const saveWorktreeStart = (
  db: Database,
  id: string,
  state: typeof WorktreeStart.Type | null,
) => {
  db.query("UPDATE agent_delegations SET worktree_start_json = ? WHERE id = ?").run(
    state === null ? null : JSON.stringify(state),
    id,
  );
};
