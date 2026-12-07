import type { Database } from "bun:sqlite";
import * as JsonSchema from "effect/JsonSchema";
import * as Schema from "effect/Schema";
import * as SchemaRepresentation from "effect/SchemaRepresentation";

export const readClientRequest = (
  db: Database,
  tool: string,
  callerThreadId: string,
  clientRequestId: string | undefined,
): unknown => {
  if (clientRequestId === undefined) return undefined;
  const row = db
    .query<{ readonly result_json: string }, [string, string, string]>(
      "SELECT result_json FROM mcp_client_requests WHERE tool = ? AND caller_thread_id = ? AND client_request_id = ?",
    )
    .get(tool, callerThreadId, clientRequestId);
  return row ? JSON.parse(row.result_json) : undefined;
};

export const recordClientRequest = (
  db: Database,
  tool: string,
  callerThreadId: string,
  clientRequestId: string | undefined,
  result: unknown,
): void => {
  if (clientRequestId === undefined) return;
  db.query(
    `INSERT OR IGNORE INTO mcp_client_requests
       (tool, client_request_id, caller_thread_id, result_json, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(tool, clientRequestId, callerThreadId, JSON.stringify(result), new Date().toISOString());
};

/** Runs `work` once per (tool, caller, clientRequestId); a retry gets the first result back. */
export const oncePerClientRequest = async <A>(
  db: Database,
  key: {
    readonly tool: string;
    readonly callerThreadId: string;
    readonly clientRequestId?: string;
  },
  work: () => Promise<A>,
): Promise<A | unknown> => {
  const prior = readClientRequest(db, key.tool, key.callerThreadId, key.clientRequestId);
  if (prior !== undefined) return prior;
  const result = await work();
  recordClientRequest(db, key.tool, key.callerThreadId, key.clientRequestId, result);
  return result;
};

interface OutputRequestRow {
  readonly id: string;
  readonly thread_id: string;
  readonly turn_id: string | null;
  readonly output_schema_json: string;
  readonly output_json: string | null;
}

export const insertOutputRequest = (
  db: Database,
  input: {
    readonly threadId: string;
    readonly turnId: string | null;
    readonly outputSchema: Record<string, unknown>;
  },
): string => {
  const id = crypto.randomUUID();
  db.query(
    `INSERT INTO turn_output_requests (id, thread_id, turn_id, output_schema_json, created_at)
     VALUES (?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.threadId,
    input.turnId,
    JSON.stringify(input.outputSchema),
    new Date().toISOString(),
  );
  return id;
};

/** The output request a running turn answers: bound to it, or the oldest one still waiting for a turn. */
export const claimOutputRequest = (
  db: Database,
  threadId: string,
  turnId: string,
): OutputRequestRow | null => {
  const bound = db
    .query<OutputRequestRow, [string, string]>(
      "SELECT * FROM turn_output_requests WHERE thread_id = ? AND turn_id = ? ORDER BY created_at DESC LIMIT 1",
    )
    .get(threadId, turnId);
  if (bound) return bound;

  const waiting = db
    .query<OutputRequestRow, [string]>(
      "SELECT * FROM turn_output_requests WHERE thread_id = ? AND turn_id IS NULL ORDER BY created_at ASC LIMIT 1",
    )
    .get(threadId);
  if (!waiting) return null;
  db.query("UPDATE turn_output_requests SET turn_id = ? WHERE id = ?").run(turnId, waiting.id);
  return { ...waiting, turn_id: turnId };
};

export const saveOutput = (db: Database, requestId: string, output: unknown): void => {
  db.query("UPDATE turn_output_requests SET output_json = ?, submitted_at = ? WHERE id = ?").run(
    JSON.stringify(output),
    new Date().toISOString(),
    requestId,
  );
};

export type TurnOutput =
  | { readonly kind: "none" }
  | { readonly kind: "pending" }
  | { readonly kind: "submitted"; readonly output: unknown };

export const readTurnOutput = (db: Database, turnId: string): TurnOutput => {
  const row = db
    .query<Pick<OutputRequestRow, "output_json">, [string]>(
      "SELECT output_json FROM turn_output_requests WHERE turn_id = ? ORDER BY created_at DESC LIMIT 1",
    )
    .get(turnId);
  if (!row) return { kind: "none" };
  return row.output_json === null
    ? { kind: "pending" }
    : { kind: "submitted", output: JSON.parse(row.output_json) };
};

export const validateAgainstJsonSchema = (
  outputSchema: Record<string, unknown>,
  value: unknown,
):
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly error: string } => {
  const document = JsonSchema.fromSchemaDraft2020_12(outputSchema);
  // A schema built from plain JSON Schema has no custom revivers, so decoding needs no services.
  const schema = SchemaRepresentation.fromJsonSchemaDocument(document) as Schema.Decoder<unknown>;
  try {
    return {
      ok: true,
      value: Schema.decodeUnknownSync(schema)(value, { onExcessProperty: "error" }),
    };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
};

const outputInstructions = (outputSchema: Record<string, unknown>): string =>
  [
    "When you finish, return your result as data: call `scuttle_submit_output` with `json` set to JSON text that matches this JSON Schema. If it is rejected, fix what it names and call it again.",
    "```json",
    JSON.stringify(outputSchema, null, 2),
    "```",
  ].join("\n");

export const withOutputInstructions = (
  message: string,
  outputSchema: Record<string, unknown> | undefined,
): string =>
  outputSchema === undefined ? message : `${message}\n\n${outputInstructions(outputSchema)}`;
