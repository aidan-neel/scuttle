import { expect, test } from "bun:test";
import { AgentTokenReport } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { readAgentTokens } from "../../src/services/agent/agentTokens.ts";
import { makeDb, threadId } from "../support/turnCostHarness.ts";

function fixture() {
  const db = makeDb();
  const worker = (parent: string, child: string) => {
    db.query(`INSERT OR IGNORE INTO threads
      (id, project_id, project_name, title, runtime, branch, cwd, provider_id, provider_kind, model, status_json, created_at, updated_at)
      SELECT ?, project_id, project_name, title, runtime, branch, cwd, provider_id, provider_kind, model, status_json, created_at, updated_at
      FROM threads WHERE id = ?`).run(child, threadId);
    db.query(`INSERT INTO agent_delegations
      (id, parent_thread_id, child_thread_id, key, role, kind, title, brief, model_selection_json, status, created_at)
      VALUES (?, ?, ?, 'SCUT-42', 'medium', 'task', 'Audit', 'Audit it', '{}', 'completed', '2026-12-01')`).run(
      parent + child,
      parent,
      child,
    );
  };
  let seq = 0;
  const turn = (
    id: string,
    detail: object | null,
    usage: object | null = null,
    status = "completed",
  ) => {
    seq++;
    db.query(`INSERT INTO turns
      (id, thread_id, seq, user_message, status, started_at, model_selection_json, cost_detail_json, usage_json, cost_usd)
      VALUES (?, ?, ?, 'go', ?, '2026-12-01', ?, ?, ?, 0.25)`).run(
      String(seq),
      id,
      seq,
      status,
      JSON.stringify({ providerId: "claude", providerKind: "claude", model: "original" }),
      detail && JSON.stringify(detail),
      usage && JSON.stringify(usage),
    );
  };
  return { db, worker, turn };
}

test("sums billed model splits once, then turn totals, then legacy usage across the crew", () => {
  const { db, worker, turn } = fixture();
  worker(threadId, "worker");
  worker("worker", "nested");
  const counts = { inputTokens: 20, outputTokens: 5, cacheReadTokens: 50, cacheCreationTokens: 10 };
  turn(threadId, { turnTotals: counts }, { inputTokens: 1, outputTokens: 1 });
  turn("worker", {
    turnTotals: counts,
    costByModel: [
      { ...counts, model: "original", costUsd: 0.2 },
      { ...counts, model: "helper", costUsd: 0.05 },
    ],
  });
  turn("worker", null, { inputTokens: 1, outputTokens: 2 });
  turn("nested", null, { inputTokens: 3, outputTokens: 4 });
  const report = Schema.decodeUnknownSync(AgentTokenReport)(readAgentTokens(db, threadId));
  expect(report.totals).toEqual({
    cacheMeasuredTokens: 240,
    inputTokens: 64,
    outputTokens: 21,
    cacheReadTokens: 150,
    cacheWriteTokens: 30,
    processedTokens: 265,
  });
  expect(report.costUsd).toBe(1);
  expect(report.threads.map((t) => [String(t.threadId), t.processedTokens])).toEqual([
    ["worker", 173],
    [threadId, 85],
    ["nested", 7],
  ]);
  expect(report.threads[0]?.key).toBe("SCUT-42");
  expect(report.models).toEqual([
    { model: "original", processedTokens: 180 },
    { model: "helper", processedTokens: 85 },
  ]);
  db.close();
});

test("deduplicates links and cycles and stops before another agent and its descendants", () => {
  const { db, worker, turn } = fixture();
  worker(threadId, "a");
  worker("a", "b");
  worker("b", "a");
  worker(threadId, "b");
  worker(threadId, "sibling");
  worker("sibling", "other");
  db.run(`INSERT INTO agents (id, project_id, name, primary_thread_id, model_selection_json, created_at, updated_at)
    VALUES ('bot','p1','Sibling','sibling','{}','2026-12-01','2026-12-01')`);
  for (const id of ["a", "b", "sibling", "other"])
    turn(id, null, { inputTokens: 1, outputTokens: 2 });
  const report = readAgentTokens(db, threadId);
  expect(report.threads).toHaveLength(3);
  expect(report.totals.processedTokens).toBe(6);
  db.close();
});

test("distinguishes missing usage and pending turns from reported zero", () => {
  const { db, worker, turn } = fixture();
  worker(threadId, "worker");
  turn(threadId, null, null, "running");
  turn("worker", null, { inputTokens: 0, outputTokens: 0 });
  const report = readAgentTokens(db, threadId);
  expect(report.threads.map((t) => [t.processedTokens, t.running])).toEqual([
    [0, false],
    [null, true],
  ]);
  db.close();
});
