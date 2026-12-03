import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import type { TurnUsage } from "@scuttle/contracts";
import { ThreadId, TurnId } from "@scuttle/shared/ids";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { recoverInterruptedThreads } from "../../src/services/threadStore.ts";
import {
  readTurnCostDetail,
  recordEstimatedCost,
  recordHarnessResult,
  recordTurnTotals,
} from "../../src/services/turnCost.ts";

const MODEL = "claude-opus-5-5";
const threadId = ThreadId.make("thread-1");
const turnId = TurnId.make("turn-1");
const usage: TurnUsage = { inputTokens: 1_000, outputTokens: 2_000, cacheReadTokens: 100_000 };
const USAGE_USD = 0.105;

const makeDb = (providerSessionId: string | null = "s1") => {
  const db = new Database(":memory:");
  applyScuttleMigrations(db);
  const at = new Date().toISOString();
  db.query(
    "INSERT INTO projects (id, name, path, created_at, updated_at) VALUES ('p1', 'p', '/p', ?1, ?1)",
  ).run(at);
  db.query(
    `INSERT INTO threads (id, project_id, project_name, title, runtime, branch, cwd, provider_id,
       provider_kind, model, status_json, provider_session_id, created_at, updated_at)
     VALUES (?1, 'p1', 'p', 't', 'local', 'main', '/p', 'claude', 'claude', ?2, '{"kind":"running"}', ?3, ?4, ?4)`,
  ).run(threadId, MODEL, providerSessionId, at);
  return db;
};

const insertRunningTurn = (
  db: Database,
  saved: { readonly usageJson?: TurnUsage; readonly turnTotals?: TurnUsage },
) =>
  db
    .query(
      `INSERT INTO turns (id, thread_id, seq, user_message, status, started_at, model_selection_json, usage_json, cost_detail_json)
       VALUES (?1, ?2, 1, 'go', 'running', ?3, ?4, ?5, ?6)`,
    )
    .run(
      turnId,
      threadId,
      new Date().toISOString(),
      JSON.stringify({ providerId: "claude", providerKind: "claude", model: MODEL }),
      saved.usageJson ? JSON.stringify(saved.usageJson) : null,
      saved.turnTotals ? JSON.stringify({ turnTotals: saved.turnTotals }) : null,
    );

const baseline = (db: Database) =>
  db
    .query<
      { readonly cost_session_id: string | null; readonly cost_session_usd: number | null },
      [string]
    >("SELECT cost_session_id, cost_session_usd FROM threads WHERE id = ?")
    .get(threadId);

const turnRow = (db: Database) =>
  db
    .query<{ readonly status: string; readonly cost_usd: number }, [string]>(
      "SELECT status, cost_usd FROM turns WHERE id = ?",
    )
    .get(turnId);

const estimate = (db: Database, providerSessionId: string | undefined) =>
  recordEstimatedCost(db, threadId, { model: MODEL, usage, providerSessionId });

const report = (db: Database, sessionCostUsd: number, providerSessionId = "s1") =>
  recordHarnessResult(db, threadId, turnId, { sessionCostUsd, providerSessionId });

describe("an interrupted turn's estimated cost", () => {
  it("prices the tokens at the model's rates", () => {
    const db = makeDb();
    insertRunningTurn(db, {});
    expect(estimate(db, "s1")).toBeCloseTo(USAGE_USD, 6);
    expect(estimate(db, undefined)).toBeCloseTo(USAGE_USD, 6);
    expect(
      recordEstimatedCost(db, threadId, {
        model: MODEL,
        usage: undefined,
        providerSessionId: "s1",
      }),
    ).toBeUndefined();
    db.close();
  });

  it("is not billed again when a later turn in a fresh session reports the session total", () => {
    const db = makeDb();
    insertRunningTurn(db, {});
    const interrupted = estimate(db, "s1") ?? 0;
    const resumed = report(db, 0.5) ?? 0;
    expect(resumed).toBeCloseTo(0.5 - USAGE_USD, 6);
    expect(interrupted + resumed).toBeCloseTo(0.5, 6);
    db.close();
  });

  it("is not billed again when the session already had a reported baseline", () => {
    const db = makeDb();
    insertRunningTurn(db, {});
    const first = report(db, 0.3) ?? 0;
    const interrupted = estimate(db, "s1") ?? 0;
    const last = report(db, 0.9) ?? 0;
    expect(baseline(db)).toEqual({ cost_session_id: "s1", cost_session_usd: 0.9 });
    expect(first + interrupted + last).toBeCloseTo(0.9, 6);
    db.close();
  });

  it("starts a new baseline when it ran in a different session", () => {
    const db = makeDb();
    insertRunningTurn(db, {});
    report(db, 0.9);
    estimate(db, "s2");
    expect(baseline(db)?.cost_session_id).toBe("s2");
    expect(baseline(db)?.cost_session_usd).toBeCloseTo(USAGE_USD, 6);
    expect(report(db, 0.2, "s2")).toBeCloseTo(0.2 - USAGE_USD, 6);
    db.close();
  });

  it("never makes a later turn's cost negative when the estimate ran high", () => {
    const db = makeDb();
    insertRunningTurn(db, {});
    estimate(db, "s1");
    expect(report(db, 0.05)).toBe(0);
    db.close();
  });
});

describe("startup recovery", () => {
  it("prices a turn left running from its turn totals, not its last call", () => {
    const db = makeDb();
    const lastCall: TurnUsage = { inputTokens: 10, outputTokens: 20, cacheReadTokens: 1_000 };
    insertRunningTurn(db, { usageJson: lastCall, turnTotals: usage });

    recoverInterruptedThreads(db);

    expect(turnRow(db)?.status).toBe("interrupted");
    expect(turnRow(db)?.cost_usd).toBeCloseTo(USAGE_USD, 6);
    expect(baseline(db)?.cost_session_usd).toBeCloseTo(USAGE_USD, 6);
    db.close();
  });

  it("falls back to the last recorded usage when the provider kept no totals", () => {
    const db = makeDb(null);
    insertRunningTurn(db, { usageJson: usage });

    recoverInterruptedThreads(db);

    expect(turnRow(db)?.cost_usd).toBeCloseTo(USAGE_USD, 6);
    expect(baseline(db)).toEqual({ cost_session_id: null, cost_session_usd: null });
    db.close();
  });

  it("records one performance row with the turn's finalized cost across repeated restarts", () => {
    const db = makeDb();
    const turnTotals = { ...usage, cacheCreationTokens: 40_000 };
    insertRunningTurn(db, { turnTotals, usageJson: { inputTokens: 10, outputTokens: 20 } });

    recoverInterruptedThreads(db);
    recoverInterruptedThreads(db);

    const turn = turnRow(db);
    expect(turn?.status).toBe("interrupted");
    expect(turn?.cost_usd).toBeCloseTo(0.355, 6);
    expect(baseline(db)?.cost_session_usd).toBe(turn?.cost_usd);
    const performance = db
      .query(
        `SELECT cost_usd, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens
         FROM model_performance_runs WHERE turn_id = ?`,
      )
      .all(turnId);
    expect(performance).toEqual([
      {
        cost_usd: turn?.cost_usd,
        input_tokens: turnTotals.inputTokens,
        output_tokens: turnTotals.outputTokens,
        cache_read_tokens: turnTotals.cacheReadTokens,
        cache_write_tokens: turnTotals.cacheCreationTokens,
      },
    ]);
    db.close();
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
