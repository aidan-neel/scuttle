import type { Database } from "bun:sqlite";
import { TurnUsage } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import * as Option from "effect/Option";
import { parseTurnUsage } from "./rowDecoders.ts";
export const ModelCostSchema = Schema.Struct({
  model: Schema.String,
  costUsd: Schema.Number,
  inputTokens: Schema.Number,
  outputTokens: Schema.Number,
  cacheReadTokens: Schema.optionalKey(Schema.Number),
  cacheCreationTokens: Schema.Number,
});

export const TurnCostDetail = Schema.Struct({
  cacheCreationTokens: Schema.optionalKey(Schema.Number),
  costByModel: Schema.optionalKey(Schema.Array(ModelCostSchema)),
});
export type TurnCostDetail = typeof TurnCostDetail.Type;

export const StoredTurnCostDetail = Schema.Struct({
  ...TurnCostDetail.fields,
  turnTotals: Schema.optionalKey(TurnUsage),
  usageSource: Schema.optionalKey(Schema.Literals(["provider", "estimate", "unmeasured"])),
});

export const decodeModelCosts = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(ModelCostSchema)),
);
export const decodeDetail = Schema.decodeUnknownOption(Schema.fromJsonString(TurnCostDetail));
export const decodeStoredDetail = Schema.decodeUnknownOption(
  Schema.fromJsonString(StoredTurnCostDetail),
);

export const usesAcpOccupancy = (kind: string | undefined) =>
  kind === "antigravity" || kind === "opencode";

export const billableUsage = (usage: TurnUsage | undefined) =>
  usage?.contextTokens === undefined ? usage : undefined;

export function storedBilling(
  row: {
    readonly usage_json: string | null;
    readonly cost_detail_json: string | null;
    readonly status: string | null;
  },
  kind: string,
) {
  const detail = Option.getOrUndefined(decodeStoredDetail(row.cost_detail_json));
  const totals = detail?.turnTotals;
  const last = parseTurnUsage(row.usage_json);
  // Pre-fix interrupted ACP rows copied occupancy (including the window) to both fields,
  // filling in both missing cache counters. A zero read alone is a legitimate miss.
  const legacyOccupancy =
    usesAcpOccupancy(kind) &&
    !detail?.usageSource &&
    !detail?.costByModel &&
    row.status === "interrupted" &&
    last !== undefined &&
    last.inputTokens > 0 &&
    last.outputTokens === 0 &&
    !last.cacheCreation1hTokens &&
    !totals?.cacheCreation1hTokens &&
    !detail?.cacheCreationTokens &&
    last.contextWindowTokens !== undefined &&
    last.inputTokens <= last.contextWindowTokens &&
    last.cacheReadTokens === 0 &&
    last.cacheCreationTokens === 0 &&
    (!totals ||
      (totals.inputTokens === last.inputTokens &&
        totals.outputTokens === last.outputTokens &&
        totals.contextWindowTokens === last.contextWindowTokens &&
        totals.cacheReadTokens === 0 &&
        totals.cacheCreationTokens === 0));
  const usage =
    legacyOccupancy || detail?.usageSource === "unmeasured"
      ? undefined
      : billableUsage(
          totals ??
            (usesAcpOccupancy(kind) && last?.cacheReadTokens === undefined ? undefined : last),
        );
  return { usage, legacyOccupancy, models: detail?.costByModel };
}

export function filterLegacyPerformance<
  T extends { turnId: string | null; cacheReadTokens: number | null; inputTokens: number },
>(db: Database, rows: T[]): T[] {
  const candidates = rows.flatMap(({ turnId, cacheReadTokens, inputTokens }) =>
    turnId && cacheReadTokens === null && inputTokens > 0 ? [turnId] : [],
  );
  if (!candidates.length || !db.query("SELECT 1 FROM sqlite_master WHERE name = 'turns'").get())
    return rows;
  const legacy = new Set<string>();
  const turns = db.query<
    {
      id: string;
      status: string;
      usage_json: string | null;
      cost_detail_json: string | null;
      kind: string;
    },
    [string]
  >(
    "SELECT id, status, usage_json, cost_detail_json, json_extract(model_selection_json,'$.providerKind') AS kind FROM turns WHERE id IN (SELECT value FROM json_each(?)) AND status='interrupted' AND json_valid(model_selection_json)",
  );
  for (const turn of turns.iterate(JSON.stringify(candidates))) {
    if (storedBilling(turn, turn.kind).legacyOccupancy) legacy.add(turn.id);
  }
  return rows.map((row) =>
    row.turnId && legacy.has(row.turnId)
      ? { ...row, inputTokens: 0, outputTokens: 0, costUsd: 0 }
      : row,
  );
}
