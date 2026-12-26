import type { Database } from "bun:sqlite";
import {
  type EnvironmentHandoffId,
  HandoffImportedResult,
  HandoffImportInput,
  ModelSelection,
  ThreadRuntime,
} from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";

/** A lead saved on this machine that hasn't started here. */
const StagedImport = Schema.Struct({
  input: HandoffImportInput,
  modelSelection: ModelSelection,
  projectId: ProjectId,
  cwd: Schema.String,
  runtime: ThreadRuntime,
  worktreePath: Schema.NullOr(Schema.String),
});
export type StagedImport = typeof StagedImport.Type;

const Json = Schema.fromJsonString(StagedImport);
const encode = Schema.encodeSync(Json);
const decode = Schema.decodeUnknownSync(Json);
const Result = Schema.fromJsonString(HandoffImportedResult);
const encodeResult = Schema.encodeSync(Result);
const decodeResult = Schema.decodeUnknownSync(Result);

type SavedImport =
  | { readonly kind: "none" }
  | {
      readonly kind: "staged";
      readonly staged: StagedImport;
      readonly result: HandoffImportedResult;
    }
  | { readonly kind: "started" };

export const readImport = (db: Database, handoffId: EnvironmentHandoffId): SavedImport => {
  const row = db
    .query<{ state: string; payload_json: string | null; result_json: string | null }, [string]>(
      "SELECT state, payload_json, result_json FROM inbound_requests WHERE request_id = ? AND kind = 'handoff'",
    )
    .get(handoffId);
  if (!row) return { kind: "none" };
  if (row.state === "done" || !row.payload_json) return { kind: "started" };

  return {
    kind: "staged",
    staged: decode(row.payload_json),
    result: decodeResult(row.result_json),
  };
};

export const saveImport = (
  db: Database,
  staged: StagedImport,
  result: HandoffImportedResult,
): void => {
  db.query(`INSERT INTO inbound_requests
    (origin_environment_id, request_id, kind, state, payload_json, result_json, created_at)
    VALUES (?, ?, 'handoff', 'running', ?, ?, ?)`).run(
    staged.input.source.id,
    staged.input.handoffId,
    encode(staged),
    encodeResult(result),
    new Date().toISOString(),
  );
};

/** Keeps the id, so a repeated start is recognised, and drops the saved copy. */
export const markImportStarted = (db: Database, handoffId: EnvironmentHandoffId): void => {
  db.query(
    `UPDATE inbound_requests SET state = 'done', payload_json = NULL
     WHERE request_id = ? AND kind = 'handoff'`,
  ).run(handoffId);
};

export const dropImport = (db: Database, handoffId: EnvironmentHandoffId): void => {
  db.query(
    "DELETE FROM inbound_requests WHERE request_id = ? AND kind = 'handoff' AND state = 'running'",
  ).run(handoffId);
};
