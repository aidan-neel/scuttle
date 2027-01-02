import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { ThreadId, TurnId } from "@scuttle/shared/ids";
import {
  parseClaudeModelCosts,
  parseClaudeTurnTotals,
  parseClaudeUsage,
} from "../../src/providers/usageParsing.ts";
import { readTurnFinalReport } from "../../src/services/turnQueries.ts";
import {
  compactionTelemetry,
  helperCostWarning,
  readTurnCostDetail,
  recordHarnessResult,
  helperModelCost,
} from "../../src/services/turnCost.ts";

const makeDb = () => {
  const db = new Database(":memory:");
  db.run(
    "CREATE TABLE threads (id TEXT PRIMARY KEY, cost_session_id TEXT, cost_session_usd REAL, cost_session_models TEXT)",
  );
  db.run(
    "CREATE TABLE turns (id TEXT PRIMARY KEY, final_report TEXT, cost_detail_json TEXT, routing_json TEXT, origin TEXT)",
  );
  db.query("INSERT INTO threads (id) VALUES (?)").run("t1");
  db.query("INSERT INTO turns (id) VALUES (?)").run("u1");
  return db;
};

const threadId = ThreadId.make("t1");
const turnId = TurnId.make("u1");

describe("helperCostWarning", () => {
  it("warns when helper models cost more than the worker's own share of the run", () => {
    const warning = helperCostWarning(0.62, 1)?.helperCostWarning;
    expect(warning).toContain("Helper models cost $0.62 of this run's $1.00");
    expect(warning).toContain("helperModels set to off");
  });

  it("stays quiet when the worker's own model is the larger share or no helper ran", () => {
    expect(helperCostWarning(0.5, 1)).toBeUndefined();
    expect(helperCostWarning(undefined, 1)).toBeUndefined();
  });
});

describe("recordHarnessResult", () => {
  it("turns a resumed session's cumulative cost into per-turn deltas", () => {
    const db = makeDb();
    const first = recordHarnessResult(db, threadId, turnId, {
      sessionCostUsd: 0.424,
      providerSessionId: "s1",
    });
    const second = recordHarnessResult(db, threadId, turnId, {
      sessionCostUsd: 0.489,
      providerSessionId: "s1",
    });
    expect(first).toBeCloseTo(0.424, 6);
    expect(second).toBeCloseTo(0.065, 6);
    db.close();
  });

  it("restarts the baseline when the provider session changes", () => {
    const db = makeDb();
    recordHarnessResult(db, threadId, turnId, { sessionCostUsd: 0.9, providerSessionId: "s1" });
    const fresh = recordHarnessResult(db, threadId, turnId, {
      sessionCostUsd: 0.12,
      providerSessionId: "s2",
    });
    expect(fresh).toBeCloseTo(0.12, 6);
    db.close();
  });

  it("passes per-turn costUsd through unchanged when the provider reports no session total", () => {
    const db = makeDb();
    expect(
      recordHarnessResult(db, threadId, turnId, { costUsd: 0.3, providerSessionId: "s1" }),
    ).toBe(0.3);
    expect(recordHarnessResult(db, threadId, turnId, {})).toBeUndefined();
    db.close();
  });
});

describe("recordHarnessResult final report", () => {
  it("stores the provider's final message so worker summaries skip mid-turn narration", () => {
    const db = makeDb();
    expect(readTurnFinalReport(db, "u1")).toBeUndefined();
    recordHarnessResult(db, threadId, turnId, { finalText: "  FINAL REPORT: one.\n" });
    expect(readTurnFinalReport(db, "u1")).toBe("FINAL REPORT: one.");
    db.close();
  });
});

describe("parseClaudeTurnTotals", () => {
  it("sums the whole turn while parseClaudeUsage keeps the last API call for context size", () => {
    const result = {
      usage: {
        input_tokens: 4,
        output_tokens: 182,
        cache_read_input_tokens: 87_157,
        iterations: [{ input_tokens: 2, output_tokens: 29, cache_read_input_tokens: 59_590 }],
      },
    };
    expect(parseClaudeTurnTotals(result)).toEqual({
      inputTokens: 4,
      outputTokens: 182,
      cacheReadTokens: 87_157,
    });
    expect(parseClaudeUsage(result)?.outputTokens).toBe(29);
  });
});

describe("recordHarnessResult cost detail", () => {
  const modelUsage = (worker: number, advisor: number) =>
    parseClaudeModelCosts({
      modelUsage: {
        "claude-sonnet": { costUSD: worker, inputTokens: 10, cacheCreationInputTokens: 500 },
        "claude-advisor": { costUSD: advisor, inputTokens: advisor > 0 ? 900 : 0 },
      },
    }) ?? [];

  it("splits each resumed turn's cost by model, including models the thread never selected", () => {
    const db = makeDb();
    db.query("INSERT INTO turns (id) VALUES (?)").run("u2");
    recordHarnessResult(db, threadId, turnId, {
      sessionCostUsd: 0.5,
      providerSessionId: "s1",
      sessionModelCosts: modelUsage(0.5, 0),
      turnTotals: { inputTokens: 10, outputTokens: 1, cacheCreationTokens: 500 },
    });
    recordHarnessResult(db, threadId, TurnId.make("u2"), {
      sessionCostUsd: 2.6,
      providerSessionId: "s1",
      sessionModelCosts: modelUsage(0.6, 2),
    });
    expect(readTurnCostDetail(db, "u1")?.cacheCreationTokens).toBe(500);
    expect(readTurnCostDetail(db, "u2")?.costByModel).toEqual([
      {
        model: "claude-sonnet",
        costUsd: 0.1,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheCreationTokens: 0,
      },
      {
        model: "claude-advisor",
        costUsd: 2,
        inputTokens: 900,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheCreationTokens: 0,
      },
    ]);
    db.close();
  });

  it("omits the split for a resumed session that has no stored per-model baseline", () => {
    const db = makeDb();
    db.run("UPDATE threads SET cost_session_id = 's1', cost_session_usd = 1");
    recordHarnessResult(db, threadId, turnId, {
      sessionCostUsd: 1.2,
      providerSessionId: "s1",
      sessionModelCosts: modelUsage(1.2, 0),
    });
    expect(readTurnCostDetail(db, "u1")?.costByModel).toBeUndefined();
    db.close();
  });

  it("rounds cost to six decimals so it never carries float noise", () => {
    const db = makeDb();
    recordHarnessResult(db, threadId, turnId, { sessionCostUsd: 0.5, providerSessionId: "s1" });
    const delta = recordHarnessResult(db, threadId, turnId, {
      sessionCostUsd: 0.6363068,
      providerSessionId: "s1",
    });
    expect(delta).toBe(0.136307);
    db.close();
  });
});

describe("helperModelCost", () => {
  const cost = (model: string, costUsd: number) => ({
    model,
    costUsd,
    inputTokens: 1,
    outputTokens: 1,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
  });

  it("sums every model other than the worker's, ignoring date and context suffixes", () => {
    const detail = {
      costByModel: [cost("claude-sonnet-5-5-20261001[1m]", 0.5), cost("claude-fable-5-2", 2)],
    };
    expect(helperModelCost(detail, "claude-sonnet-5-5")).toEqual({
      helperModels: ["claude-fable-5-2"],
      helperCostUsd: 2,
    });
  });

  it("reports zero helper cost when only the worker's model was billed", () => {
    const detail = { costByModel: [cost("claude-sonnet-5-5", 1)] };
    expect(helperModelCost(detail, "claude-sonnet-5-5")).toEqual({
      helperModels: [],
      helperCostUsd: 0,
    });
  });

  it("omits helper cost when the provider reports no per-model breakdown", () => {
    expect(helperModelCost(undefined, "claude-sonnet-5-5")).toBeUndefined();
    expect(helperModelCost({ costByModel: [] }, "claude-sonnet-5-5")).toBeUndefined();
  });
});

describe("compactionTelemetry", () => {
  const compaction = { kind: "compaction", startedAt: "2026-11-29T00:00:00.000Z" } as const;
  const nowMs = Date.parse("2026-11-29T00:01:30.000Z");

  it("counts every compaction of a run and adds up the time each one took", () => {
    expect(
      compactionTelemetry(
        [
          { ...compaction, status: "completed", durationMs: 45_000 },
          { ...compaction, kind: "tool", status: "completed", durationMs: 9_000 },
          { ...compaction, status: "failed", durationMs: 5_000 },
        ],
        nowMs,
      ),
    ).toEqual({ compactionCount: 2, compactionDurationMs: 50_000 });
  });

  it("measures a compaction that is still running up to now", () => {
    expect(compactionTelemetry([{ ...compaction, status: "running" }], nowMs)).toEqual({
      compactionCount: 1,
      compactionDurationMs: 90_000,
    });
  });

  it("reports zero when the run never compacted", () => {
    expect(compactionTelemetry([], nowMs)).toEqual({
      compactionCount: 0,
      compactionDurationMs: 0,
    });
  });
});
