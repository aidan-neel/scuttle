import type { Database } from "bun:sqlite";
import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TurnId } from "@scuttle/shared/ids";
import { recoverInterruptedThreads } from "../../src/services/threadStore.ts";
import { readTurnCostDetail, recordHarnessResult } from "../../src/services/turnCost.ts";
import {
  baseline,
  costRows,
  insertRunningTurn,
  makeDb,
  runFakeClaudeTurn,
  threadId,
  turnId,
} from "../support/turnCostHarness.ts";
import { removeDir } from "../support/removeDir.ts";

const resumedTurnId = TurnId.make("turn-2");
const interruptedUsage = { input_tokens: 0, output_tokens: 30_000 };
const INTERRUPTED_USD = 0.75;
const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) removeDir(dir);
});

const makeThread = () => {
  const dir = mkdtempSync(join(tmpdir(), "scuttle-resumed-cost-"));
  dirs.push(dir);
  return { db: makeDb("s1", dir), dir };
};

const stopTurnMidStream = (db: Database, dir: string) => {
  insertRunningTurn(db, {});
  return runFakeClaudeTurn({
    db,
    dir,
    turnId,
    lines: [
      {
        type: "stream_event",
        event: { type: "message_start", message: { usage: interruptedUsage } },
      },
      {
        type: "stream_event",
        event: { type: "content_block_delta", delta: { type: "text_delta", text: "Working" } },
      },
    ],
    onEvent: (event, abort) => {
      if (event.kind === "turn.delta" && event.channel === "assistant") abort();
    },
  });
};

const resumeWithSessionTotal = (db: Database, dir: string, totalCostUsd: number) => {
  insertRunningTurn(db, { id: resumedTurnId, seq: 2 });
  return runFakeClaudeTurn({
    db,
    dir,
    turnId: resumedTurnId,
    lines: [
      {
        type: "result",
        result: "Done.",
        session_id: "s1",
        usage: { input_tokens: 1_000, output_tokens: 2_000 },
        total_cost_usd: totalCostUsd,
      },
    ],
  });
};

describe("a turn resumed in a new Claude process after an interruption", () => {
  it.each([0.5, 1.2])(
    "bills the whole $%p session total when the session had no earlier report",
    async (sessionTotal) => {
      const { db, dir } = makeThread();

      await stopTurnMidStream(db, dir);
      await resumeWithSessionTotal(db, dir, sessionTotal);

      expect(costRows(db, turnId)).toEqual({
        turn: INTERRUPTED_USD,
        performance: [INTERRUPTED_USD],
      });
      expect(costRows(db, resumedTurnId)).toEqual({
        turn: sessionTotal,
        performance: [sessionTotal],
      });
      db.close();
    },
  );

  it("bills only the new spend after a server restart when the session had an earlier report", async () => {
    const { db, dir } = makeThread();
    recordHarnessResult(db, threadId, TurnId.make("turn-0"), {
      sessionCostUsd: 2,
      providerSessionId: "s1",
    });
    insertRunningTurn(db, { turnTotals: { inputTokens: 0, outputTokens: 30_000 } });

    recoverInterruptedThreads(db);
    await resumeWithSessionTotal(db, dir, 2.5);

    expect(costRows(db, turnId)).toEqual({ turn: INTERRUPTED_USD, performance: [INTERRUPTED_USD] });
    expect(costRows(db, resumedTurnId)).toEqual({ turn: 0.5, performance: [0.5] });
    expect(baseline(db)).toEqual({ cost_session_id: "s1", cost_session_usd: 2.5 });
    db.close();
  });
});

describe("a reported Claude session total", () => {
  const modelCost = (costUsd: number) => ({
    model: "claude-opus-5-5",
    costUsd,
    inputTokens: 10,
    outputTokens: 20,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
  });

  it("bills only the change between consecutive cumulative reports", () => {
    using db = makeDb();
    const report = (sessionCostUsd: number) =>
      recordHarnessResult(db, threadId, turnId, { sessionCostUsd, providerSessionId: "s1" });

    expect(report(1)).toBe(1);
    expect(report(1.6)).toBe(0.6);
  });

  it("bills the whole report when the counter restarts below the stored total", () => {
    using db = makeDb();
    insertRunningTurn(db, { id: resumedTurnId });
    recordHarnessResult(db, threadId, turnId, {
      sessionCostUsd: 2,
      sessionModelCosts: [modelCost(2)],
      providerSessionId: "s1",
    });

    const restarted = recordHarnessResult(db, threadId, resumedTurnId, {
      sessionCostUsd: 0.5,
      sessionModelCosts: [modelCost(0.5)],
      providerSessionId: "s1",
    });

    expect(restarted).toBe(0.5);
    expect(readTurnCostDetail(db, resumedTurnId)?.costByModel).toEqual([modelCost(0.5)]);
  });
});
