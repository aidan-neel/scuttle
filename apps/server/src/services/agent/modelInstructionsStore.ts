import type { Database } from "bun:sqlite";
import {
  MODEL_INSTRUCTIONS_PROVIDERS,
  type ModelInstructions,
  type ModelInstructionsProvider,
  type UpdateModelInstructionsInput,
} from "@scuttle/contracts";
import { MODEL_INSTRUCTION_STARTERS } from "./modelInstructionStarters.ts";

interface ModelInstructionsRow {
  /** Null while the profile still follows the starter. */
  readonly content: string | null;
  readonly enabled: number;
  readonly updated_at: string;
}

export const readModelInstructions = (
  db: Database,
  provider: ModelInstructionsProvider,
): ModelInstructions => {
  const row = db
    .query<ModelInstructionsRow, [string]>(
      "SELECT content, enabled, updated_at FROM model_instructions WHERE provider = ?",
    )
    .get(provider);
  const starter = MODEL_INSTRUCTION_STARTERS[provider];

  return {
    provider,
    content: row?.content ?? starter,
    starter,
    customized: row !== null && row.content !== null,
    enabled: row?.enabled === 1,
    updatedAt: row?.updated_at ?? null,
  };
};

export const listModelInstructions = (db: Database): ReadonlyArray<ModelInstructions> =>
  MODEL_INSTRUCTIONS_PROVIDERS.map((provider) => readModelInstructions(db, provider));

const writeRow = (
  db: Database,
  provider: ModelInstructionsProvider,
  row: { readonly content: string | null; readonly enabled: boolean; readonly now: string },
): ModelInstructions => {
  db.query(
    `INSERT INTO model_instructions (provider, content, enabled, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(provider) DO UPDATE SET
       content = excluded.content, enabled = excluded.enabled, updated_at = excluded.updated_at`,
  ).run(provider, row.content, row.enabled ? 1 : 0, row.now);

  return readModelInstructions(db, provider);
};

export const writeModelInstructions = (
  db: Database,
  provider: ModelInstructionsProvider,
  input: UpdateModelInstructionsInput,
  now: string,
): ModelInstructions => {
  const current = readModelInstructions(db, provider);
  const content = input.content ?? current.content;

  return writeRow(db, provider, {
    content: content === current.starter ? null : content,
    enabled: input.enabled ?? current.enabled,
    now,
  });
};

/** Goes back to the starter text and leaves the profile on or off as it was. */
export const resetModelInstructions = (
  db: Database,
  provider: ModelInstructionsProvider,
  now: string,
): ModelInstructions =>
  writeRow(db, provider, {
    content: null,
    enabled: readModelInstructions(db, provider).enabled,
    now,
  });
