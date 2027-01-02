import { test, expect } from "bun:test";
import { museEvents } from "../../src/providers/museEvents.ts";
import { addTurnUsage, parseClaudeTurnTotals } from "../../src/providers/usageParsing.ts";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { readAgentTokens } from "../../src/services/agent/agentTokens.ts";
import { estimateTurnCost, settleUsage } from "../../src/services/turnCost.ts";
import {
  recoverInterruptedThreads,
  readTurnById,
  readThreadById,
} from "../../src/services/threadStore.ts";
import {
  MODEL,
  makeDb,
  threadId,
  turnId,
  insertRunningTurn,
  costRows,
} from "../support/turnCostHarness.ts";

test("Muse occupancy survives interruption and restart without a bill", () => {
  const events = museEvents(() => {});
  events.notify("session/contextUsage", { usedTokens: 380000, windowTokens: 1000000 });
  const { usage, turnTotals } = events.result();
  const live = settleUsage("muse", true, turnTotals, usage, 120);
  expect(live.billedUsage).toBeUndefined();
  expect(live.finalizedUsage?.contextTokens).toBe(380000);
  using db = makeDb();
  insertRunningTurn(db, { usageJson: usage!, assistantMessage: "partial" });
  db.run("UPDATE turns SET model_selection_json=?", [
    JSON.stringify({ providerKind: "muse", providerId: "muse", model: "ember" }),
  ]);
  recoverInterruptedThreads(db);
  expect(costRows(db, turnId).turn).toBe(0);
  expect(
    readTurnById(db, turnId, readThreadById(db, threadId)!.modelSelection)?.usage?.contextTokens,
  ).toBe(380000);
  expect(readAgentTokens(db, threadId).totals.inputTokens).toBe(0);
});
test("v30 database upgrades before recovery and reopens idempotently", () => {
  using db = makeDb();
  insertRunningTurn(db, { usageJson: { inputTokens: 7, outputTokens: 1, cacheReadTokens: 0 } });
  db.exec(
    "ALTER TABLE model_performance_runs DROP COLUMN cache_read_known; ALTER TABLE turns DROP COLUMN steering_json; PRAGMA user_version=30; UPDATE scuttle_meta SET value=(SELECT schema_version FROM pragma_schema_version) WHERE key='schema_cookie'",
  );
  expect(applyScuttleMigrations(db)).toBe(true);
  recoverInterruptedThreads(db);
  expect(db.query("SELECT cache_read_known FROM model_performance_runs").get()).toEqual({
    cache_read_known: 1,
  });
  expect(applyScuttleMigrations(db)).toBe(false);
});
test("historical ACP zero hit with independently reported output remains billable", () => {
  using db = makeDb();
  const usage = {
    inputTokens: 100,
    outputTokens: 20,
    cacheReadTokens: 0,
    cacheCreationTokens: 0,
    contextWindowTokens: 1000000,
  };
  insertRunningTurn(db, { usageJson: usage, turnTotals: usage });
  db.run("UPDATE turns SET status='interrupted',cost_usd=0.25,model_selection_json=?", [
    JSON.stringify({ providerKind: "antigravity", providerId: "antigravity", model: "neon" }),
  ]);
  const report = readAgentTokens(db, threadId);
  expect(report.costUsd).toBe(0.25);
  expect(report.totals).toMatchObject({ inputTokens: 100, outputTokens: 20, cacheReadTokens: 0 });
});
const call = { inputTokens: 100, outputTokens: 12, cacheReadTokens: 900 };
test("incomplete model splits retain aggregate cache reads", () => {
  using db = makeDb();
  insertRunningTurn(db, {});
  db.run("UPDATE turns SET cost_detail_json=?", [
    JSON.stringify({
      turnTotals: call,
      costByModel: [
        { model: "opus", inputTokens: 100, outputTokens: 12, costUsd: 1, cacheCreationTokens: 0 },
      ],
    }),
  ]);
  const report = readAgentTokens(db, threadId);
  expect(report.totals).toMatchObject({ cacheReadTokens: 900, processedTokens: 1012 });
  expect(report.models[0]?.model).toBe("opus");
});
test("a helper-only split cannot replace complete billed turn totals", () => {
  using db = makeDb();
  insertRunningTurn(db, {});
  db.run("UPDATE turns SET cost_detail_json=?", [
    JSON.stringify({
      turnTotals: call,
      costByModel: [
        {
          model: "helper",
          inputTokens: 10,
          outputTokens: 2,
          cacheReadTokens: 50,
          cacheCreationTokens: 0,
          costUsd: 0.1,
        },
      ],
    }),
  ]);
  const report = readAgentTokens(db, threadId);
  expect(report.totals).toMatchObject({
    inputTokens: 100,
    outputTokens: 12,
    cacheReadTokens: 900,
    processedTokens: 1012,
  });
  expect(report.models).toEqual([
    { model: MODEL, processedTokens: 950 },
    { model: "helper", processedTokens: 62 },
  ]);
});
test("aggregate cache fallback preserves known helper counts", () => {
  using db = makeDb();
  insertRunningTurn(db, {});
  db.run("UPDATE turns SET cost_detail_json=?", [
    JSON.stringify({
      turnTotals: call,
      costByModel: [
        { model: "opus", inputTokens: 90, outputTokens: 10, costUsd: 1, cacheCreationTokens: 0 },
        {
          model: "helper",
          inputTokens: 10,
          outputTokens: 2,
          cacheReadTokens: 50,
          costUsd: 0.1,
          cacheCreationTokens: 0,
        },
      ],
    }),
  ]);
  const report = readAgentTokens(db, threadId);
  expect(report.totals).toMatchObject({ cacheReadTokens: 900, processedTokens: 1012 });
  expect(report.models).toEqual([
    { model: "opus", processedTokens: 950 },
    { model: "helper", processedTokens: 62 },
  ]);
});
test("partial streaming counters preserve measured calls in either order", () => {
  const missing = { inputTokens: 100, outputTokens: 2 };
  for (const totals of [addTurnUsage(call, missing), addTurnUsage(missing, call)]) {
    expect(totals).toMatchObject({
      inputTokens: 200,
      cacheReadTokens: 900,
      cacheMeasuredTokens: 1000,
    });
    using db = makeDb();
    insertRunningTurn(db, { turnTotals: totals });
    expect(readAgentTokens(db, threadId).totals).toMatchObject({
      cacheMeasuredTokens: 1000,
      cacheReadTokens: 900,
    });
  }
});
test("Claude mixed TTL creation is priced at 2x for 1h and 1.25x for 5m", () => {
  const usage = parseClaudeTurnTotals({
    usage: {
      input_tokens: 0,
      output_tokens: 0,
      cache_creation_input_tokens: 3000,
      cache_creation: { ephemeral_1h_input_tokens: 2000, ephemeral_5m_input_tokens: 1000 },
    },
  })!;
  expect(estimateTurnCost("claude-opus-5-5", usage)).toBe(0.02625);
  expect(estimateTurnCost("claude-opus-5-5", addTurnUsage(usage, usage))).toBe(0.0525);
});
