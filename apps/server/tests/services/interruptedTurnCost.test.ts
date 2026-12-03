import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TurnUsage } from "@scuttle/contracts";
import { ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { DEFAULT_CREW_LIMITS } from "../../src/serverLimits.ts";
import * as EventBus from "../../src/services/EventBus.ts";
import { parseTurnUsage } from "../../src/services/rowDecoders.ts";
import { readThreadById, recoverInterruptedThreads } from "../../src/services/threadStore.ts";
import {
  readTurnCostDetail,
  recordEstimatedCost,
  recordHarnessResult,
  recordTurnTotals,
} from "../../src/services/turnCost.ts";
import { readTurnById } from "../../src/services/turnQueries.ts";
import { type ActiveRun, launchTurnExecution } from "../../src/services/turnRunner.ts";
import { makeClaudeConfig, writeFakeScript } from "../support/fakeProvider.ts";

const MODEL = "claude-opus-5-5";
const threadId = ThreadId.make("thread-1");
const turnId = TurnId.make("turn-1");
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

const makeDb = (providerSessionId: string | null = "s1", cwd = "/p") => {
  const db = new Database(":memory:");
  applyScuttleMigrations(db);
  const at = new Date().toISOString();
  db.query(
    "INSERT INTO projects (id, name, path, created_at, updated_at) VALUES ('p1', 'p', '/p', ?1, ?1)",
  ).run(at);
  db.query(
    `INSERT INTO threads (id, project_id, project_name, title, runtime, branch, cwd, provider_id,
       provider_kind, model, status_json, provider_session_id, created_at, updated_at)
     VALUES (?1, 'p1', 'p', 't', 'local', 'main', ?2, 'claude', 'claude', ?3, '{"kind":"running"}', ?4, ?5, ?5)`,
  ).run(threadId, cwd, MODEL, providerSessionId, at);
  return db;
};

const insertRunningTurn = (
  db: Database,
  saved: {
    readonly assistantMessage?: string;
    readonly usageJson?: TurnUsage;
    readonly turnTotals?: TurnUsage;
  },
) =>
  db
    .query(
      `INSERT INTO turns (id, thread_id, seq, user_message, status, started_at, model_selection_json, usage_json, cost_detail_json, assistant_message)
       VALUES (?1, ?2, 1, 'go', 'running', ?3, ?4, ?5, ?6, ?7)`,
    )
    .run(
      turnId,
      threadId,
      new Date().toISOString(),
      JSON.stringify({ providerId: "claude", providerKind: "claude", model: MODEL }),
      saved.usageJson ? JSON.stringify(saved.usageJson) : null,
      saved.turnTotals ? JSON.stringify({ turnTotals: saved.turnTotals }) : null,
      saved.assistantMessage ?? "",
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
) => {
  const turn = turnRow(db);
  expect(turn?.status).toBe(status);
  expect(turn?.cost_usd).toBe(costUsd);
  expect(parseTurnUsage(turn?.usage)).toEqual(finalizedUsage);
  expect(parseTurnUsage(turn?.totals)).toEqual(finalizedUsage);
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
    expect(baseline(db)?.cost_session_usd).toBe(ESTIMATED_USD);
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

    expectFinalUsage(db, "interrupted", turnTotals, 0.355);
    expect(baseline(db)?.cost_session_usd).toBe(0.355);
    db.close();
  });
});

describe("settling a streamed Claude reply", () => {
  it.each([
    { status: "interrupted", usage: estimatedUsage, costUsd: ESTIMATED_USD },
    { status: "completed", usage: { inputTokens: 1_000, outputTokens: 2 }, costUsd: 0.00505 },
  ] satisfies ReadonlyArray<{
    status: "interrupted" | "completed";
    usage: TurnUsage;
    costUsd: number;
  }>)("records the expected output usage when $status", async ({ status, usage, costUsd }) => {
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
      const messages = status === "completed" ? [...lines, result] : lines;
      const stream = messages.map((line) => JSON.stringify(line)).join("\n");
      const script = writeFakeScript(
        dir,
        "fake-claude",
        `const rl = (await import("node:readline")).createInterface({ input: process.stdin });
           rl.once("line", () => console.log(${JSON.stringify(stream)}));`,
      );
      const eventBus = await Effect.runPromise(Effect.provide(EventBus.EventBus, EventBus.layer));
      const thread = readThreadById(db, threadId);
      if (!thread) throw new Error("Expected a running thread");
      const turn = readTurnById(db, turnId, thread.modelSelection);
      if (!turn) throw new Error("Expected a running turn");
      const activeRuns = new Map<string, ActiveRun>();
      eventBus.subscribe((event) => {
        if (
          status === "interrupted" &&
          event.kind === "turn.delta" &&
          event.channel === "assistant" &&
          event.offset !== undefined &&
          event.offset + event.delta.length === streamedText.length
        ) {
          activeRuns.get(threadId)?.controller.abort();
        }
      });

      launchTurnExecution(
        {
          db,
          eventBus,
          activeRuns,
          pendingApprovals: new Map(),
          updateThreadStatus: () => null,
          onProjectActivity: () => {},
          maxTurnMs: 3_000,
          crewLimits: DEFAULT_CREW_LIMITS,
        },
        thread,
        turn,
        turn.userMessage,
        makeClaudeConfig(script),
      );
      const run = activeRuns.get(threadId);
      if (!run) throw new Error("Expected an active run");
      await run.donePromise;

      expectFinalUsage(db, status, usage, costUsd);
      expect(readThreadById(db, threadId)?.lastUsage).toEqual(
        status === "interrupted" ? streamedUsage : usage,
      );
    } finally {
      rmSync(dir, { recursive: true, force: true });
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
