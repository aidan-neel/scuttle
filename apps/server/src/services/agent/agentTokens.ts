import type { Database } from "bun:sqlite";
import type { AgentTokenReport, TurnUsage } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Option from "effect/Option";
import { FALLBACK_MODEL, parseModelSelection, parseTurnUsage } from "../rowDecoders.ts";
import { decodeStoredDetail } from "../turnCost.ts";

interface TokenRow {
  id: string;
  key: string | null;
  title: string;
  model: string;
  status: string | null;
  cost_usd: number | null;
  usage_json: string | null;
  cost_detail_json: string | null;
  model_selection_json: string | null;
}

const TOKEN_ROWS = `
  WITH RECURSIVE crew(id) AS (
    SELECT ?
    UNION
    SELECT d.child_thread_id FROM agent_delegations d JOIN crew c ON c.id = d.parent_thread_id
    WHERE d.child_thread_id NOT IN (SELECT primary_thread_id FROM agents)
  )
  SELECT t.id, d.key, COALESCE(d.title, t.title) AS title, t.model,
         u.status, u.cost_usd, u.usage_json, u.cost_detail_json, u.model_selection_json
  FROM crew c JOIN threads t ON t.id = c.id
  LEFT JOIN agent_delegations d ON d.id = (
    SELECT id FROM agent_delegations WHERE child_thread_id = t.id ORDER BY created_at DESC LIMIT 1
  )
  LEFT JOIN turns u ON u.thread_id = t.id`;

function turnModels(row: TokenRow): ReadonlyArray<TurnUsage & { readonly model: string }> {
  if (!row.model_selection_json) return [];
  const detail = Option.getOrUndefined(decodeStoredDetail(row.cost_detail_json));
  // Harness deltas already include the main model, plus any billed helpers.
  if (
    detail?.costByModel?.some(
      (m) => m.inputTokens + m.outputTokens + m.cacheReadTokens + m.cacheCreationTokens > 0,
    )
  ) {
    return detail.costByModel;
  }
  const usage = detail?.turnTotals ?? parseTurnUsage(row.usage_json);
  if (!usage) return [];
  const { model } = parseModelSelection(row.model_selection_json, {
    ...FALLBACK_MODEL,
    model: row.model,
  });
  return [{ ...usage, model }];
}

export function readAgentTokens(db: Database, primaryThreadId: ThreadId): AgentTokenReport {
  const totals = {
    processedTokens: 0,
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  };
  const models = new Map<string, number>();
  type ThreadEntry = AgentTokenReport["threads"][number];
  const threads = new Map<string, ThreadEntry>();
  let costUsd = 0;
  for (const row of db.query<TokenRow, [string]>(TOKEN_ROWS).iterate(primaryThreadId)) {
    const prior = threads.get(row.id);
    let processedTokens = prior?.processedTokens ?? null;
    costUsd += row.cost_usd ?? 0;
    for (const usage of turnModels(row)) {
      const {
        inputTokens,
        outputTokens,
        cacheReadTokens = 0,
        cacheCreationTokens = 0,
        model,
      } = usage;
      const count = inputTokens + outputTokens + cacheReadTokens + cacheCreationTokens;
      totals.inputTokens += inputTokens;
      totals.outputTokens += outputTokens;
      totals.cacheReadTokens += cacheReadTokens;
      totals.cacheWriteTokens += cacheCreationTokens;
      totals.processedTokens += count;
      processedTokens = (processedTokens ?? 0) + count;
      models.set(model, (models.get(model) ?? 0) + count);
    }
    threads.set(row.id, {
      threadId: ThreadId.make(row.id),
      key: row.key,
      title: row.title,
      model: row.model,
      processedTokens,
      running: prior?.running === true || row.status === "running",
    });
  }
  return {
    totals,
    costUsd,
    threads: [...threads.values()].sort(
      (a, b) => (b.processedTokens ?? -1) - (a.processedTokens ?? -1),
    ),
    models: Array.from(models, ([model, processedTokens]) => ({ model, processedTokens })).sort(
      (a, b) => b.processedTokens - a.processedTokens,
    ),
  };
}
