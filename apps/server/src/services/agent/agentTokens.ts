import type { Database } from "bun:sqlite";
import type { AgentTokenReport, TurnUsage } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import { FALLBACK_MODEL, parseModelSelection } from "../rowDecoders.ts";
import { storedBilling } from "../turnBilling.ts";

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

function turnModels(row: TokenRow): {
  counts: ReadonlyArray<TurnUsage & { readonly model: string }>;
  cost: number;
} {
  if (!row.model_selection_json) return { counts: [], cost: 0 };
  const { model, providerKind } = parseModelSelection(row.model_selection_json, {
    ...FALLBACK_MODEL,
    model: row.model,
  });
  const { usage, models, legacyOccupancy } = storedBilling(row, providerKind);
  const cost = legacyOccupancy ? 0 : (row.cost_usd ?? 0);
  if (usage?.cacheReadTokens !== undefined && models?.length) {
    const remaining = {
      inputTokens: usage.inputTokens,
      outputTokens: usage.outputTokens,
      cacheCreationTokens: usage.cacheCreationTokens ?? 0,
      cacheReadTokens: usage.cacheReadTokens,
    };
    for (const split of models) {
      remaining.inputTokens -= split.inputTokens;
      remaining.outputTokens -= split.outputTokens;
      remaining.cacheCreationTokens -= split.cacheCreationTokens;
      remaining.cacheReadTokens -= split.cacheReadTokens ?? 0;
    }
    const missing = models.filter((m) => m.cacheReadTokens === undefined);
    const incomplete = Object.values(remaining).some((value) => value > 0);
    if (incomplete || missing.length) {
      const reconciled =
        Object.values(remaining).every((value) => value >= 0) &&
        usage.cacheMeasuredTokens === undefined;
      if (reconciled && !missing.length) {
        return { counts: [...models, { ...remaining, model }], cost };
      }
      const sameCalls =
        !remaining.inputTokens && !remaining.outputTokens && !remaining.cacheCreationTokens;
      if (reconciled && sameCalls && missing.length === 1) {
        return {
          counts: models.map((m) =>
            m === missing[0] ? { ...m, cacheReadTokens: remaining.cacheReadTokens } : m,
          ),
          cost,
        };
      }
      return {
        counts: [{ ...usage, model: sameCalls && models.length === 1 ? models[0]!.model : model }],
        cost,
      };
    }
  }
  const counts = models?.some(
    (m) => m.inputTokens + m.outputTokens + (m.cacheReadTokens ?? 0) + m.cacheCreationTokens > 0,
  )
    ? models
    : usage
      ? [{ ...usage, model }]
      : [];
  return { counts, cost };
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
  let unmeasured = 0;
  for (const row of db.query<TokenRow, [string]>(TOKEN_ROWS).iterate(primaryThreadId)) {
    const prior = threads.get(row.id);
    let processedTokens = prior?.processedTokens ?? null;
    const { cost, counts } = turnModels(row);
    costUsd += cost;
    for (const usage of counts) {
      if (usage.cacheMeasuredTokens !== undefined)
        unmeasured +=
          usage.inputTokens +
          (usage.cacheCreationTokens ?? 0) +
          (usage.cacheReadTokens ?? 0) -
          usage.cacheMeasuredTokens;
      else if (usage.cacheReadTokens === undefined)
        unmeasured += usage.inputTokens + (usage.cacheCreationTokens ?? 0);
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
    totals: {
      ...totals,
      ...(unmeasured
        ? { cacheMeasuredTokens: totals.processedTokens - totals.outputTokens - unmeasured }
        : {}),
    },
    costUsd,
    threads: [...threads.values()].sort(
      (a, b) => (b.processedTokens ?? -1) - (a.processedTokens ?? -1),
    ),
    models: Array.from(models, ([model, processedTokens]) => ({ model, processedTokens })).sort(
      (a, b) => b.processedTokens - a.processedTokens,
    ),
  };
}
