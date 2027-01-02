import type { Database } from "bun:sqlite";
import { storedBilling } from "../turnBilling.ts";
import { isObject } from "../../providers/guards.ts";
import { ProviderKind, type UsageProviderFilter } from "@scuttle/contracts";

const VALID_PROVIDERS = new Set<string>(ProviderKind.literals);

const isProviderKind = (v: string): v is ProviderKind => VALID_PROVIDERS.has(v);

interface RawUsageRow {
  readonly providerKind: ProviderKind;
  readonly model: string;
  readonly bucketHour: string;
  readonly sessionId: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cacheMeasuredTokens?: number | undefined;
  readonly cacheCreation1hTokens?: number | undefined;
  readonly cacheMeasured?: boolean;
  readonly cacheReadTokens: number;
  readonly cacheWriteTokens: number;
  readonly costUsd: number;
}

export const readIndexedRows = (
  db: Database,
  startHour: string,
  provider: UsageProviderFilter,
): ReadonlyArray<RawUsageRow> => {
  type DbRow = {
    readonly provider_kind: string;
    readonly model: string;
    readonly bucket_hour: string;
    readonly session_id: string;
    readonly input_tokens: number;
    readonly output_tokens: number;
    readonly cache_read_tokens: number;
    readonly cache_write_tokens: number;
    readonly cost_usd: number;
  };
  const rows =
    provider === "all"
      ? db
          .query<DbRow, [string]>(
            `SELECT provider_kind, model, bucket_hour, session_id,
                    input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd
             FROM usage_buckets
             WHERE bucket_hour >= ?`,
          )
          .all(startHour)
      : db
          .query<DbRow, [string, string]>(
            `SELECT provider_kind, model, bucket_hour, session_id,
                    input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, cost_usd
             FROM usage_buckets
             WHERE bucket_hour >= ? AND provider_kind = ?`,
          )
          .all(startHour, provider);

  const out: RawUsageRow[] = [];
  for (const r of rows) {
    if (!isProviderKind(r.provider_kind)) continue;
    out.push({
      providerKind: r.provider_kind,
      model: r.model,
      bucketHour: r.bucket_hour,
      sessionId: r.session_id,
      inputTokens: r.input_tokens,
      outputTokens: r.output_tokens,
      cacheReadTokens: r.cache_read_tokens,
      cacheWriteTokens: r.cache_write_tokens,
      costUsd: r.cost_usd,
    });
  }
  return out;
};

export const readScuttleTurnRows = (
  db: Database,
  startIso: string,
  provider: UsageProviderFilter,
  indexedSessions: ReadonlySet<string>,
): ReadonlyArray<RawUsageRow> => {
  type TurnDbRow = {
    readonly thread_id: string;
    readonly provider_session_id: string | null;
    readonly started_at: string;
    readonly cost_usd: number;
    readonly usage_json: string | null;
    readonly status: string;
    readonly cost_detail_json: string | null;
    readonly model_selection_json: string;
  };
  const rows = db
    .query<TurnDbRow, [string]>(
      `SELECT t.thread_id, th.provider_session_id, t.started_at, t.cost_usd, t.usage_json, t.status, t.cost_detail_json, t.model_selection_json
       FROM turns t
       JOIN threads th ON th.id = t.thread_id
       WHERE t.started_at >= ? AND (t.usage_json IS NOT NULL OR t.cost_detail_json IS NOT NULL)`,
    )
    .all(startIso);

  const out: RawUsageRow[] = [];
  for (const r of rows) {
    let msRec: unknown;
    try {
      msRec = JSON.parse(r.model_selection_json);
    } catch {
      continue;
    }
    if (!isObject(msRec)) continue;
    const pk = typeof msRec.providerKind === "string" ? msRec.providerKind : "";
    if (!isProviderKind(pk)) continue;
    if (provider !== "all" && pk !== provider) continue;
    if (r.provider_session_id && indexedSessions.has(`${pk}:${r.provider_session_id}`)) {
      continue;
    }
    const model = typeof msRec.model === "string" && msRec.model.length > 0 ? msRec.model : pk;
    const { usage } = storedBilling(r, pk);
    if (!usage) continue;
    const {
      inputTokens,
      outputTokens,
      cacheReadTokens = 0,
      cacheCreationTokens: cacheWriteTokens = 0,
    } = usage;
    if (
      inputTokens === 0 &&
      outputTokens === 0 &&
      cacheReadTokens === 0 &&
      cacheWriteTokens === 0
    ) {
      continue;
    }
    out.push({
      providerKind: pk,
      cacheMeasuredTokens: usage.cacheMeasuredTokens,
      cacheCreation1hTokens: usage.cacheCreation1hTokens,
      cacheMeasured: usage.cacheReadTokens !== undefined,
      model,
      bucketHour: r.started_at.slice(0, 13),
      sessionId: r.provider_session_id || `scuttle:${r.thread_id}`,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      costUsd: r.cost_usd > 0 ? r.cost_usd : 0,
    });
  }
  return out;
};
