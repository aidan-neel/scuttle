import type { Database } from "bun:sqlite";
import { type ActivityItem, type RecordMeasuredRunInput, type TurnUsage } from "@scuttle/contracts";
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

import {
  billableUsage,
  usesAcpOccupancy,
  decodeModelCosts,
  decodeDetail,
  decodeStoredDetail,
  type StoredTurnCostDetail,
  type TurnCostDetail,
} from "./turnBilling.ts";
export { decodeStoredDetail } from "./turnBilling.ts";
const decodeModelSelection = Schema.decodeUnknownOption(
  Schema.fromJsonString(
    Schema.Struct({
      model: Schema.String,
      providerId: Schema.optionalKey(Schema.String),
      providerKind: Schema.optionalKey(Schema.String),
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
    const since = (key: Exclude<keyof ModelCost, "model" | "cacheReadTokens">) =>
      Math.max(0, now[key] - (before?.[key] ?? 0));
    const delta: ModelCost = {
      model: now.model,
      costUsd: roundUsd(since("costUsd")),
      inputTokens: since("inputTokens"),
      outputTokens: since("outputTokens"),
      ...omitUndefined({
        cacheReadTokens:
          now.cacheReadTokens === undefined || (before && before.cacheReadTokens === undefined)
            ? undefined
            : Math.max(0, now.cacheReadTokens - (before?.cacheReadTokens ?? 0)),
      }),
      cacheCreationTokens: since("cacheCreationTokens"),
    };
    const used =
      delta.costUsd + delta.inputTokens + delta.outputTokens + (delta.cacheReadTokens ?? 0);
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
  const patch: Record<string, unknown> = { ...detail };
  if (turnTotals !== undefined) patch.turnTotals = turnTotals;
  if (Object.keys(patch).length === 0) return;
  // `json_patch` merges objects, so the newest totals replace the old object instead of adding keys.
  db.query(
    turnTotals === undefined
      ? "UPDATE turns SET cost_detail_json = json_patch(COALESCE(cost_detail_json, '{}'), ?) WHERE id = ?"
      : "UPDATE turns SET cost_detail_json = json_patch(json_remove(COALESCE(cost_detail_json, '{}'), '$.turnTotals'), ?) WHERE id = ?",
  ).run(JSON.stringify(patch), turnId);
};

export const recordTurnTotals = (db: Database, turnId: TurnId, turnTotals: TurnUsage): void => {
  if (billableUsage(turnTotals)) writeDetail(db, turnId, { turnTotals, usageSource: "provider" });
};

const usageCostDetail = (turnTotals: TurnUsage | undefined) =>
  omitUndefined({ cacheCreationTokens: turnTotals?.cacheCreationTokens, turnTotals });

export const settleUsage = (
  kind: string,
  interrupted: boolean,
  totals: TurnUsage | undefined,
  snapshot: TurnUsage | undefined,
  streamedChars: number,
) => {
  const acp = usesAcpOccupancy(kind) || kind === "muse";
  const reported = billableUsage(totals ?? (acp ? undefined : snapshot));
  const estimate = interrupted && !acp;
  const billedUsage = estimate ? interruptedTurnUsage(reported, streamedChars) : reported;
  const usageSource = !billedUsage
    ? "unmeasured"
    : billedUsage.outputTokens !== reported?.outputTokens
      ? "estimate"
      : "provider";
  return { billedUsage, usageSource, finalizedUsage: estimate ? billedUsage : snapshot } as const;
};

export const interruptedTurnUsage = (
  usage: TurnUsage | undefined,
  streamedChars: number,
): TurnUsage | undefined => {
  if (usage?.contextTokens !== undefined) return undefined;
  const outputFloor = Math.ceil(streamedChars / 4);
  if (usage === undefined && outputFloor === 0) return undefined;

  return {
    ...usage,
    inputTokens: usage?.inputTokens ?? 0,
    outputTokens: Math.max(usage?.outputTokens ?? 0, outputFloor),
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
    readonly usageSource?: "provider" | "estimate" | "unmeasured";
    readonly providerSessionId?: string;
  },
  options: { readonly writeFinalReport?: boolean } = {},
): number | undefined => {
  if (
    options.writeFinalReport !== false &&
    result.finalText !== undefined &&
    result.finalText.trim().length > 0
  ) {
    db.query("UPDATE turns SET final_report = ? WHERE id = ?").run(result.finalText.trim(), turnId);
  }
  const cacheDetail = {
    ...usageCostDetail(billableUsage(result.turnTotals)),
    ...omitUndefined({
      usageSource:
        result.usageSource ?? (billableUsage(result.turnTotals) ? "provider" : undefined),
    }),
  };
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
  const sameSession = baseline?.cost_session_id === result.providerSessionId;
  const counterReset = sameSession && result.sessionCostUsd < (baseline?.cost_session_usd ?? 0);
  const resumed = sameSession && !counterReset;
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

// Claude's resumed session total leaves out a killed process's spend, so estimates never move the session baseline.
export const estimateTurnCost = (
  model: string,
  usage: TurnUsage | undefined,
): number | undefined => {
  if (!usage || usage.contextTokens !== undefined) return undefined;
  const { inputTokens, outputTokens, cacheReadTokens, cacheCreationTokens } = usage;
  const costUsd = roundUsd(
    estimateCostUsd(model, {
      inputTokens,
      outputTokens,
      cacheReadTokens: cacheReadTokens ?? 0,
      cacheWriteTokens: cacheCreationTokens ?? 0,
      cacheCreation1hTokens: usage.cacheCreation1hTokens,
    }),
  );
  return costUsd > 0 ? costUsd : undefined;
};

export const recordTurnPerformance = (
  db: Database,
  input: RecordMeasuredRunInput,
  usage: TurnUsage | undefined,
  completedAt: string,
) => {
  if (!readPerformanceTrackingEnabled(db)) return null;
  usage = billableUsage(usage);

  return upsertMeasuredRunSync(
    db,
    {
      ...input,
      ...omitUndefined({
        costUsd: input.costUsd ?? estimateTurnCost(input.model, usage),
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
        readonly provider_kind: string;
      },
      []
    >(
      `SELECT t.id, t.thread_id, t.cost_usd, t.completed_at, t.duration_ms, t.assistant_message, t.usage_json,
              t.cost_detail_json, t.model_selection_json, th.provider_id, th.provider_kind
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
    const {
      billedUsage: usage,
      usageSource,
      finalizedUsage: snapshot,
    } = settleUsage(
      selection.providerKind ?? turn.provider_kind,
      true,
      savedTotals,
      lastUsage,
      turn.assistant_message.length,
    );
    const costUsd = turn.cost_usd === 0 ? estimateTurnCost(selection.model, usage) : undefined;

    const finalizedCost = costUsd ?? turn.cost_usd;
    db.query("UPDATE turns SET cost_usd = ?, usage_json = ? WHERE id = ?").run(
      finalizedCost,
      snapshot === undefined ? null : JSON.stringify(snapshot),
      turn.id,
    );
    writeDetail(db, turn.id, {
      ...usageCostDetail(usage),
      usageSource,
    });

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
