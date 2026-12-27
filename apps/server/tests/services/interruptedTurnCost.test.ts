import type { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TurnUsage } from "@scuttle/contracts";
import { parseTurnUsage } from "../../src/services/rowDecoders.ts";
import { readThreadById, recoverInterruptedThreads } from "../../src/services/threadStore.ts";
import {
  estimateTurnCost,
  readTurnCostDetail,
  recordHarnessResult,
  recordTurnTotals,
} from "../../src/services/turnCost.ts";
import {
  baseline,
  insertRunningTurn,
  MODEL,
  makeDb,
  runFakeClaudeTurn,
  threadId,
  turnId,
} from "../support/turnCostHarness.ts";
import { removeDir } from "../support/removeDir.ts";

const usage: TurnUsage = { inputTokens: 1_000, outputTokens: 2_000, cacheReadTokens: 100_000 };
const USAGE_USD = 0.105;
const streamedText = "A streamed reply. ".repeat(89);
const streamedUsage = {
  inputTokens: 1_000,
  outputTokens: 1,
  cacheReadTokens: 2_000,
  cacheCreationTokens: 800,
};
const estimatedUsage = { ...streamedUsage, outputTokens: 401 };
const ESTIMATED_USD = 0.021025;
const untouchedBaseline = { cost_session_id: null, cost_session_usd: null };

const turnRow = (db: Database) =>
  db
    .query<
      {
        readonly status: string;
        readonly cost_usd: number;
        readonly usage: string | null;
        readonly totals: string | null;
      },
      [string]
    >(
      `SELECT status, cost_usd, json_extract(usage_json, '$') AS usage,
              json_extract(cost_detail_json, '$.turnTotals') AS totals
       FROM turns WHERE id = ?`,
    )
    .get(turnId);

const expectFinalUsage = (
  db: Database,
  status: "completed" | "interrupted",
  finalizedUsage: TurnUsage,
  costUsd: number,
  turnTotals: TurnUsage = finalizedUsage,
) => {
  const turn = turnRow(db);
  expect(turn?.status).toBe(status);
  expect(turn?.cost_usd).toBe(costUsd);
  expect(parseTurnUsage(turn?.usage)).toEqual(finalizedUsage);
  expect(parseTurnUsage(turn?.totals)).toEqual(turnTotals);
  const performance = db
    .query(
      `SELECT cost_usd, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens
       FROM model_performance_runs WHERE turn_id = ?`,
    )
    .all(turnId);
  expect(performance).toEqual([
    {
      cost_usd: costUsd,
      input_tokens: finalizedUsage.inputTokens,
      output_tokens: finalizedUsage.outputTokens,
      cache_read_tokens: finalizedUsage.cacheReadTokens ?? 0,
      cache_write_tokens: finalizedUsage.cacheCreationTokens ?? 0,
    },
  ]);
};

describe("an interrupted turn's estimated cost", () => {
  it("prices the tokens at the model's rates", () => {
    expect(estimateTurnCost(MODEL, usage)).toBeCloseTo(USAGE_USD, 6);
    expect(estimateTurnCost(MODEL, undefined)).toBeUndefined();
  });
});

describe("startup recovery", () => {
  it("prices persisted streamed text and records the finalized usage only once", () => {
    using db = makeDb();
    insertRunningTurn(db, {
      assistantMessage: streamedText,
      usageJson: streamedUsage,
      turnTotals: streamedUsage,
    });

    recoverInterruptedThreads(db);
    recoverInterruptedThreads(db);

    expectFinalUsage(db, "interrupted", estimatedUsage, ESTIMATED_USD);
    expect(baseline(db)).toEqual(untouchedBaseline);
  });

  it("prices saved output when no provider usage was persisted", () => {
    using db = makeDb(null);
    insertRunningTurn(db, { assistantMessage: streamedText });

    recoverInterruptedThreads(db);

    expectFinalUsage(
      db,
      "interrupted",
      { inputTokens: 0, outputTokens: 401, cacheReadTokens: 0, cacheCreationTokens: 0 },
      0.010025,
    );
  });

  it("prices a turn left running from its turn totals, not its last call", () => {
    const db = makeDb();
    const lastCall: TurnUsage = { inputTokens: 10, outputTokens: 20, cacheReadTokens: 1_000 };
    insertRunningTurn(db, { usageJson: lastCall, turnTotals: usage });

    recoverInterruptedThreads(db);

    expect(turnRow(db)?.status).toBe("interrupted");
    expect(turnRow(db)?.cost_usd).toBeCloseTo(USAGE_USD, 6);
    expect(baseline(db)).toEqual(untouchedBaseline);
    db.close();
  });

  it("falls back to the last recorded usage when the provider kept no totals", () => {
    const db = makeDb(null);
    insertRunningTurn(db, { usageJson: usage });

    recoverInterruptedThreads(db);

    expect(turnRow(db)?.cost_usd).toBeCloseTo(USAGE_USD, 6);
    expect(baseline(db)).toEqual(untouchedBaseline);
    db.close();
  });

  it("records one performance row with the turn's finalized cost across repeated restarts", () => {
    const db = makeDb();
    const turnTotals = { ...usage, cacheCreationTokens: 40_000 };
    insertRunningTurn(db, { turnTotals, usageJson: { inputTokens: 10, outputTokens: 20 } });

    recoverInterruptedThreads(db);
    recoverInterruptedThreads(db);

    expectFinalUsage(db, "interrupted", turnTotals, 0.355);
    expect(baseline(db)).toEqual(untouchedBaseline);
    db.close();
  });
});

describe("settling a streamed Claude reply", () => {
  it.each([
    {
      status: "interrupted",
      usage: estimatedUsage,
      totals: estimatedUsage,
      costUsd: ESTIMATED_USD,
    },
    {
      status: "completed",
      usage: { inputTokens: 1_000, outputTokens: 2, startContextTokens: 3_800 },
      totals: { inputTokens: 1_000, outputTokens: 2 },
      costUsd: 0.00505,
    },
  ] satisfies ReadonlyArray<{
    status: "interrupted" | "completed";
    usage: TurnUsage;
    totals: TurnUsage;
    costUsd: number;
  }>)("records the expected usage when $status", async ({ status, usage, totals, costUsd }) => {
    const dir = mkdtempSync(join(tmpdir(), "scuttle-interrupted-cost-"));
    using db = makeDb("s1", dir);
    try {
      insertRunningTurn(db, {});
      const providerUsage = {
        input_tokens: streamedUsage.inputTokens,
        output_tokens: streamedUsage.outputTokens,
        cache_read_input_tokens: streamedUsage.cacheReadTokens,
        cache_creation_input_tokens: streamedUsage.cacheCreationTokens,
      };
      const lines = [
        {
          type: "stream_event",
          event: { type: "message_start", message: { usage: providerUsage } },
        },
        ...[streamedText.slice(0, 800), streamedText.slice(800)].map((text) => ({
          type: "stream_event",
          event: { type: "content_block_delta", delta: { type: "text_delta", text } },
        })),
      ];
      const result = {
        type: "result",
        result: streamedText,
        usage: { input_tokens: 1_000, output_tokens: 2 },
        total_cost_usd: 0.00505,
      };
      await runFakeClaudeTurn({
        db,
        dir,
        turnId,
        lines: status === "completed" ? [...lines, result] : lines,
        onEvent: (event, abort) => {
          if (
            status === "interrupted" &&
            event.kind === "turn.delta" &&
            event.channel === "assistant" &&
            event.offset !== undefined &&
            event.offset + event.delta.length === streamedText.length
          ) {
            abort();
          }
        },
      });

      expectFinalUsage(db, status, usage, costUsd, totals);
      expect(readThreadById(db, threadId)?.lastUsage).toEqual(
        status === "interrupted" ? { ...streamedUsage, startContextTokens: 3_800 } : usage,
      );
    } finally {
      removeDir(dir);
    }
  });
});

describe("a running turn's saved totals", () => {
  it("stay out of the cost detail that task status reports", () => {
    const db = makeDb();
    insertRunningTurn(db, {});
    recordTurnTotals(db, turnId, usage);
    recordHarnessResult(db, threadId, turnId, { turnTotals: { ...usage, cacheCreationTokens: 7 } });

    expect(readTurnCostDetail(db, turnId)).toEqual({ cacheCreationTokens: 7 });
    db.close();
  });
});
