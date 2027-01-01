import { describe, expect, test } from "bun:test";
import { MODEL_INSTRUCTIONS_PROVIDERS, type ModelInstructions } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { MODEL_INSTRUCTION_STARTERS } from "../../src/services/agent/modelInstructionStarters.ts";
import {
  listModelInstructions,
  readModelInstructions,
} from "../../src/services/agent/modelInstructionsStore.ts";
import { apiRequest, runApp } from "../support/appRun.ts";

const sendJson = <A>(method: string, path: string, body?: unknown) =>
  Effect.gen(function* () {
    const response = (yield* apiRequest(method, path, body))!;
    const json = (yield* Effect.promise(() => response.json())) as A;
    return { status: response.status, json };
  });

describe("model instructions", () => {
  test("start from every provider's starter, switched off", () =>
    runApp(() =>
      Effect.gen(function* () {
        const { json } = yield* sendJson<ReadonlyArray<ModelInstructions>>(
          "GET",
          "/api/model-instructions",
        );

        expect(json.map((entry) => entry.provider)).toEqual([...MODEL_INSTRUCTIONS_PROVIDERS]);
        for (const entry of json) {
          expect(entry).toMatchObject({ enabled: false, customized: false, updatedAt: null });
          expect(entry.content).toBe(MODEL_INSTRUCTION_STARTERS[entry.provider]);
          expect(entry.content).toMatch(/model-specific instructions\n\nApplies to /);
        }
      }),
    ));

  test("save edits per provider and go back to the starter without switching off", () =>
    runApp(() =>
      Effect.gen(function* () {
        const { db } = yield* Sqlite.SqliteDatabase;

        const saved = yield* sendJson<ModelInstructions>("PUT", "/api/model-instructions/claude", {
          content: "Be brief.",
          enabled: true,
        });
        expect(saved.json).toMatchObject({ content: "Be brief.", customized: true, enabled: true });
        expect(readModelInstructions(db, "claude")).toEqual(saved.json);
        expect(readModelInstructions(db, "codex").customized).toBe(false);

        const reset = yield* sendJson<ModelInstructions>(
          "POST",
          "/api/model-instructions/claude/reset",
        );
        expect(reset.json).toMatchObject({
          content: MODEL_INSTRUCTION_STARTERS.claude,
          customized: false,
          enabled: true,
        });
      }),
    ));

  test("keep an emptied profile empty", () =>
    runApp(() =>
      Effect.gen(function* () {
        const { json } = yield* sendJson<ModelInstructions>("PUT", "/api/model-instructions/muse", {
          content: "",
        });

        expect(json).toMatchObject({ content: "", customized: true });
      }),
    ));

  test("reject unknown providers and oversized text without storing anything", () =>
    runApp(() =>
      Effect.gen(function* () {
        const { db } = yield* Sqlite.SqliteDatabase;

        const unknown = yield* sendJson("PUT", "/api/model-instructions/cursor", { enabled: true });
        const oversized = yield* sendJson("PUT", "/api/model-instructions/claude", {
          content: "x".repeat(32_001),
        });

        expect([unknown.status, oversized.status]).toEqual([404, 400]);
        expect(listModelInstructions(db).every((entry) => entry.updatedAt === null)).toBe(true);
      }),
    ));
});
