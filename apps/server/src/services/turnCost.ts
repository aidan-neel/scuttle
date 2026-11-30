import type { Database } from "bun:sqlite";
import type { ActivityItem, TurnUsage } from "@scuttle/contracts";
import type { ThreadId, TurnId } from "@scuttle/shared/ids";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { ModelCost } from "../providers/types.ts";

const ModelCostSchema = Schema.Struct({
  model: Schema.String,
  costUsd: Schema.Number,
  inputTokens: Schema.Number,
  outputTokens: Schema.Number,
  cacheReadTokens: Schema.Number,
  cacheCreationTokens: Schema.Number,
});

const TurnCostDetail = Schema.Struct({
  cacheCreationTokens: Schema.optionalKey(Schema.Number),
  costByModel: Schema.optionalKey(Schema.Array(ModelCostSchema)),
});
export type TurnCostDetail = typeof TurnCostDetail.Type;

const decodeModelCosts = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(ModelCostSchema)),
);
const decodeDetail = Schema.decodeUnknownOption(Schema.fromJsonString(TurnCostDetail));

export const roundUsd = (usd: number): number => Math.round(usd * 1e6) / 1e6;

export const modelCostDeltas = (
  current: ReadonlyArray<ModelCost>,
  prior: ReadonlyArray<ModelCost>,
): ReadonlyArray<ModelCost> =>
  current.flatMap((now) => {
    const before = prior.find((p) => p.model === now.model);
    const since = (key: Exclude<keyof ModelCost, "model">) =>
      Math.max(0, now[key] - (before?.[key] ?? 0));
    const delta: ModelCost = {
      model: now.model,
      costUsd: roundUsd(since("costUsd")),
      inputTokens: since("inputTokens"),
      outputTokens: since("outputTokens"),
      cacheReadTokens: since("cacheReadTokens"),
      cacheCreationTokens: since("cacheCreationTokens"),
    };
    const used = delta.costUsd + delta.inputTokens + delta.outputTokens + delta.cacheReadTokens;
    return used + delta.cacheCreationTokens > 0 ? [delta] : [];
  });

const baseModel = (model: string) => model.replace(/\[[^\]]*\]$/, "").replace(/-\d{8}$/, "");

export const helperModelCost = (
  detail: TurnCostDetail | undefined,
  workerModel: string | undefined,
) => {
  const billed = detail?.costByModel ?? [];
  if (workerModel === undefined || billed.length === 0) return undefined;
  const helpers = billed.filter((cost) => baseModel(cost.model) !== baseModel(workerModel));
  return {
    helperModels: helpers.map((cost) => cost.model),
    helperCostUsd: roundUsd(helpers.reduce((sum, cost) => sum + cost.costUsd, 0)),
  };
};

export const helperCostWarning = (helperCostUsd: number | undefined, runCostUsd: number) => {
  if (helperCostUsd === undefined || helperCostUsd <= runCostUsd - helperCostUsd) return undefined;
  const helper = helperCostUsd.toFixed(2);
  const total = runCostUsd.toFixed(2);
  return {
    helperCostWarning: `Helper models cost $${helper} of this run's $${total}, more than the worker's own model. For Claude workers, delegate with helperModels set to off to disable the advisor.`,
  };
};

export interface CompactionTelemetry {
  readonly compactionCount: number;
  readonly compactionDurationMs: number;
}

export const compactionTelemetry = (
  activities: ReadonlyArray<Pick<ActivityItem, "kind" | "status" | "startedAt" | "durationMs">>,
  nowMs: number,
): CompactionTelemetry => {
  const compactions = activities.filter((activity) => activity.kind === "compaction");
  return {
    compactionCount: compactions.length,
    compactionDurationMs: compactions.reduce(
      (total, { status, startedAt, durationMs }) =>
        total +
        (durationMs ?? (status === "running" ? Math.max(0, nowMs - Date.parse(startedAt)) : 0)),
      0,
    ),
  };
};

export const readTurnCostDetail = (db: Database, turnId: string): TurnCostDetail | undefined => {
  const row = db
    .query<{ readonly cost_detail_json: string | null }, [string]>(
      "SELECT cost_detail_json FROM turns WHERE id = ?",
    )
    .get(turnId);
  return Option.getOrUndefined(decodeDetail(row?.cost_detail_json));
};

const writeDetail = (db: Database, turnId: TurnId, detail: TurnCostDetail): void => {
  if (Object.keys(detail).length === 0) return;
  db.query("UPDATE turns SET cost_detail_json = ? WHERE id = ?").run(
    JSON.stringify(detail),
    turnId,
  );
};

// Claude's mid-run reports omit the window, which only arrives with the final result.
export const carryContextWindow = (next: TurnUsage, previous: TurnUsage | undefined): TurnUsage =>
  next.contextWindowTokens === undefined && previous?.contextWindowTokens !== undefined
    ? { ...next, contextWindowTokens: previous.contextWindowTokens }
    : next;

export const recordHarnessResult = (
  db: Database,
  threadId: ThreadId,
  turnId: TurnId,
  result: {
    readonly finalText?: string;
    readonly costUsd?: number;
    readonly sessionCostUsd?: number;
    readonly sessionModelCosts?: ReadonlyArray<ModelCost>;
    readonly turnTotals?: TurnUsage;
    readonly providerSessionId?: string;
  },
): number | undefined => {
  if (result.finalText !== undefined && result.finalText.trim().length > 0) {
    db.query("UPDATE turns SET final_report = ? WHERE id = ?").run(result.finalText.trim(), turnId);
  }
  const cacheCreationTokens = result.turnTotals?.cacheCreationTokens;
  const cacheDetail = cacheCreationTokens === undefined ? {} : { cacheCreationTokens };
  if (result.sessionCostUsd === undefined || result.providerSessionId === undefined) {
    writeDetail(db, turnId, cacheDetail);
    const cost = result.costUsd ?? result.sessionCostUsd;
    return cost === undefined ? undefined : roundUsd(cost);
  }
  const baseline = db
    .query<
      {
        readonly cost_session_id: string | null;
        readonly cost_session_usd: number | null;
        readonly cost_session_models: string | null;
      },
      [string]
    >("SELECT cost_session_id, cost_session_usd, cost_session_models FROM threads WHERE id = ?")
    .get(threadId);
  const resumed = baseline?.cost_session_id === result.providerSessionId;
  const priorUsd = resumed ? (baseline?.cost_session_usd ?? 0) : 0;
  const priorModels = resumed
    ? Option.getOrUndefined(decodeModelCosts(baseline?.cost_session_models))
    : [];
  db.query(
    "UPDATE threads SET cost_session_id = ?, cost_session_usd = ?, cost_session_models = ? WHERE id = ?",
  ).run(
    result.providerSessionId,
    result.sessionCostUsd,
    result.sessionModelCosts ? JSON.stringify(result.sessionModelCosts) : null,
    threadId,
  );
  writeDetail(db, turnId, {
    ...cacheDetail,
    // A resumed session without a stored baseline would report its whole history as this turn.
    ...(result.sessionModelCosts && priorModels
      ? { costByModel: modelCostDeltas(result.sessionModelCosts, priorModels) }
      : {}),
  });
  return roundUsd(Math.max(0, result.sessionCostUsd - priorUsd));
};
