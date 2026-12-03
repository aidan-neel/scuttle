import type { Database } from "bun:sqlite";
import { type ActivityItem, type RecordMeasuredRunInput, TurnUsage } from "@scuttle/contracts";
import type { ThreadId, TurnId } from "@scuttle/shared/ids";
import { omitUndefined } from "@scuttle/shared/object";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { ModelCost } from "../providers/types.ts";
import {
  readPerformanceTrackingEnabled,
  upsertMeasuredRunSync,
} from "./ModelPerformanceService.ts";
import { parseTurnUsage } from "./rowDecoders.ts";
import { estimateCostUsd } from "./usage/pricing.ts";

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
type TurnCostDetail = typeof TurnCostDetail.Type;

const StoredTurnCostDetail = Schema.Struct({
  ...TurnCostDetail.fields,
  turnTotals: Schema.optionalKey(TurnUsage),
});

const decodeModelCosts = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(ModelCostSchema)),
);
const decodeDetail = Schema.decodeUnknownOption(Schema.fromJsonString(TurnCostDetail));
const decodeStoredDetail = Schema.decodeUnknownOption(Schema.fromJsonString(StoredTurnCostDetail));
const decodeModelSelection = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      model: Schema.String,
      providerId: Schema.optionalKey(Schema.String),
      effort: Schema.optionalKey(Schema.String),
    }),
  ),
);

export const roundUsd = (usd: number): number => Math.round(usd * 1e6) / 1e6;

const modelCostDeltas = (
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

const writeDetail = (
  db: Database,
  turnId: string,
  { turnTotals, ...detail }: typeof StoredTurnCostDetail.Type,
): void => {
  if (turnTotals !== undefined) {
    db.query(
      "UPDATE turns SET cost_detail_json = json_set(COALESCE(cost_detail_json, '{}'), '$.turnTotals', json(?)) WHERE id = ?",
    ).run(JSON.stringify(turnTotals), turnId);
  }

  if (Object.keys(detail).length === 0) return;
  db.query(
    "UPDATE turns SET cost_detail_json = json_patch(COALESCE(cost_detail_json, '{}'), ?) WHERE id = ?",
  ).run(JSON.stringify(detail), turnId);
};

export const recordTurnTotals = (db: Database, turnId: TurnId, turnTotals: TurnUsage): void =>
  writeDetail(db, turnId, { turnTotals });

const usageCostDetail = (turnTotals: TurnUsage | undefined) =>
  omitUndefined({ cacheCreationTokens: turnTotals?.cacheCreationTokens, turnTotals });

export const interruptedTurnUsage = (
  usage: TurnUsage | undefined,
  streamedChars: number,
): TurnUsage | undefined => {
  const outputFloor = Math.ceil(streamedChars / 4);
  if (usage === undefined && outputFloor === 0) return undefined;

  return {
    ...usage,
    inputTokens: usage?.inputTokens ?? 0,
    outputTokens: Math.max(usage?.outputTokens ?? 0, outputFloor),
    cacheReadTokens: usage?.cacheReadTokens ?? 0,
    cacheCreationTokens: usage?.cacheCreationTokens ?? 0,
  };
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
  const cacheDetail = usageCostDetail(result.turnTotals);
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

// Moving the session baseline past the estimate keeps a later cumulative report from billing it again.
export const recordEstimatedCost = (
  db: Database,
  threadId: string,
  estimate: {
    readonly model: string;
    readonly usage: TurnUsage | undefined;
    readonly providerSessionId: string | undefined;
  },
): number | undefined => {
  if (estimate.usage === undefined) return undefined;
  const { inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens } = estimate.usage;
  const costUsd = roundUsd(
    estimateCostUsd(estimate.model, {
      inputTokens,
      outputTokens,
      cacheReadTokens: cacheReadTokens ?? 0,
      cacheWriteTokens: cacheCreationTokens ?? 0,
    }),
  );
  if (costUsd <= 0) return undefined;
  if (estimate.providerSessionId !== undefined) {
    db.query(
      `UPDATE threads SET
         cost_session_usd = CASE WHEN cost_session_id IS ?1 THEN COALESCE(cost_session_usd, 0) + ?2 ELSE ?2 END,
         cost_session_models = CASE WHEN cost_session_id IS ?1 THEN cost_session_models ELSE '[]' END,
         cost_session_id = ?1
       WHERE id = ?3`,
    ).run(estimate.providerSessionId, costUsd, threadId);
  }
  return costUsd;
};

export const recordTurnPerformance = (
  db: Database,
  input: RecordMeasuredRunInput,
  usage: TurnUsage | undefined,
  completedAt: string,
) => {
  if (!readPerformanceTrackingEnabled(db)) return null;

  return upsertMeasuredRunSync(
    db,
    {
      ...input,
      ...omitUndefined({
        inputTokens: usage?.inputTokens,
        outputTokens: usage?.outputTokens,
        cacheReadTokens: usage?.cacheReadTokens,
        cacheWriteTokens: usage?.cacheCreationTokens,
      }),
    },
    completedAt,
  );
};

export const recordRecoveredTurnCosts = (db: Database, now: string): void => {
  const running = db
    .query<
      {
        readonly id: string;
        readonly thread_id: string;
        readonly cost_usd: number;
        readonly completed_at: string | null;
        readonly duration_ms: number | null;
        readonly assistant_message: string;
        readonly usage_json: string | null;
        readonly cost_detail_json: string | null;
        readonly model_selection_json: string;
        readonly provider_id: string;
        readonly provider_session_id: string | null;
      },
      []
    >(
      `SELECT t.id, t.thread_id, t.cost_usd, t.completed_at, t.duration_ms, t.assistant_message, t.usage_json,
              t.cost_detail_json, t.model_selection_json, th.provider_id, th.provider_session_id
       FROM turns t JOIN threads th ON th.id = t.thread_id
       WHERE t.status = 'running'`,
    )
    .all();
  for (const turn of running) {
    const selection = Option.getOrUndefined(decodeModelSelection(turn.model_selection_json));
    if (selection === undefined) continue;

    const lastUsage = parseTurnUsage(turn.usage_json);
    const savedTotals = Option.getOrUndefined(
      decodeStoredDetail(turn.cost_detail_json),
    )?.turnTotals;
    const usage = interruptedTurnUsage(savedTotals ?? lastUsage, turn.assistant_message.length);
    const costUsd =
      turn.cost_usd === 0
        ? recordEstimatedCost(db, turn.thread_id, {
            model: selection.model,
            usage,
            providerSessionId: turn.provider_session_id ?? undefined,
          })
        : undefined;

    const finalizedCost = costUsd ?? turn.cost_usd;
    db.query("UPDATE turns SET cost_usd = ?, usage_json = ? WHERE id = ?").run(
      finalizedCost,
      usage === undefined ? null : JSON.stringify(usage),
      turn.id,
    );
    writeDetail(db, turn.id, usageCostDetail(usage));

    recordTurnPerformance(
      db,
      {
        providerId: selection.providerId ?? turn.provider_id,
        model: selection.model,
        ...omitUndefined({ effort: selection.effort }),
        threadId: turn.thread_id,
        turnId: turn.id,
        durationMs: turn.duration_ms ?? 0,
        costUsd: finalizedCost,
      },
      usage,
      turn.completed_at ?? now,
    );
  }
};
