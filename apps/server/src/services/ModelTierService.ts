import { omitUndefined } from "@scuttle/shared/object";
import {
  type ApplyModelStackSyncResult,
  type GlobalModelStackSyncSnapshot,
  type ModelSelection,
  reviewGroupError,
  type ModelTierConfig,
  type ModelTierScope,
  type ModelTierSize,
  modelTierScopeKey,
  type ResolvedModelTiers,
  resolveEffectiveModelTiers,
  type ProviderUsageLimitSnapshot,
  type ScopedModelTierConfigs,
} from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as EventBus from "./EventBus.ts";
import {
  applySyncedGlobalModelStack,
  readGlobalModelStackSnapshot,
  readScopeConfig,
  readScopedModelTierConfigs,
  writeModelStackEnabled,
  writeModelTierScope,
} from "./modelStack/modelTierStore.ts";
import { readModelStackPolicy } from "./modelStack/presetStore.ts";
import {
  DEFAULT_MIN_REMAINING_PERCENT,
  pickQuotaAwareSeat,
  type SeatQuotaDecision,
} from "./usage/limits/quotaFallback.ts";

export {
  applySyncedGlobalModelStack,
  readGlobalModelStackSnapshot,
  readGlobalModelStackUpdatedAt,
  readModelStackEnabled,
  readScopedModelTierConfigs,
  writeModelStackEnabled,
  writeModelTierScope,
} from "./modelStack/modelTierStore.ts";

interface TierTarget {
  readonly projectId?: string | undefined;
  readonly agentId?: string | undefined;
}

interface QuotaAwareSeatInput {
  readonly size: ModelTierSize;
  readonly limits: ReadonlyArray<ProviderUsageLimitSnapshot>;
  readonly target?: TierTarget;
  readonly minRemainingPercent?: number;
  readonly eligible?: (selection: ModelSelection) => boolean;
}

export class InvalidReviewGroup extends Schema.TaggedError<InvalidReviewGroup>()(
  "InvalidReviewGroup",
  { message: Schema.String },
) {}

export class ModelTierService extends Context.Service<
  ModelTierService,
  {
    readonly getAll: () => Effect.Effect<ScopedModelTierConfigs>;
    readonly setScope: (
      scope: ModelTierScope,
      config: ModelTierConfig,
    ) => Effect.Effect<ScopedModelTierConfigs, InvalidReviewGroup>;
    readonly setEnabled: (enabled: boolean) => Effect.Effect<ScopedModelTierConfigs>;
    readonly getGlobalSyncSnapshot: () => Effect.Effect<GlobalModelStackSyncSnapshot>;
    readonly applySyncedGlobal: (
      incoming: GlobalModelStackSyncSnapshot,
    ) => Effect.Effect<ApplyModelStackSyncResult, InvalidReviewGroup>;
    readonly resolveFor: (target?: TierTarget) => Effect.Effect<ResolvedModelTiers>;
    readonly resolveQuotaAwareSeat: (
      input: QuotaAwareSeatInput,
    ) => Effect.Effect<SeatQuotaDecision>;
  }
>()("scuttle/server/ModelTierService") {}

const make = Effect.gen(function* () {
  const { db } = yield* Sqlite.SqliteDatabase;
  const eventBus = yield* EventBus.EventBus;

  const getAll = () => Effect.sync(() => readScopedModelTierConfigs(db));

  const validateReviewGroups = (previous: ModelTierConfig, config: ModelTierConfig) =>
    Effect.gen(function* () {
      for (const group of ["panel", "council"] as const) {
        const seats = config[group];
        if (!seats?.length || JSON.stringify(previous[group]) === JSON.stringify(seats)) continue;
        const message = reviewGroupError(group, seats);
        if (message) return yield* new InvalidReviewGroup({ message });
      }
    });

  const setScope = Effect.fn("ModelTierService.setScope")(function* (
    scope: ModelTierScope,
    config: ModelTierConfig,
  ) {
    const previous = readScopeConfig(db, modelTierScopeKey(scope));
    yield* validateReviewGroups(previous, config);

    const next = writeModelTierScope(db, scope, config);
    yield* eventBus.publish({ kind: "modelTiers.updated", modelTiers: next });
    return next;
  });

  const setEnabled = Effect.fn("ModelTierService.setEnabled")(function* (enabled: boolean) {
    writeModelStackEnabled(db, enabled);
    const next = readScopedModelTierConfigs(db);
    yield* eventBus.publish({ kind: "modelTiers.updated", modelTiers: next });
    return next;
  });

  const getGlobalSyncSnapshot = () => Effect.sync(() => readGlobalModelStackSnapshot(db));

  const applySyncedGlobal = Effect.fn("ModelTierService.applySyncedGlobal")(function* (
    incoming: GlobalModelStackSyncSnapshot,
  ) {
    const previous = readScopeConfig(db, "global");
    yield* validateReviewGroups(previous, incoming.global);

    const result = applySyncedGlobalModelStack(db, incoming);
    if (result.applied) {
      yield* eventBus.publish({ kind: "modelTiers.updated", modelTiers: result.modelTiers });
    }
    return result;
  });

  const resolveFor = (target?: TierTarget) =>
    Effect.sync(() => resolveEffectiveModelTiers(readScopedModelTierConfigs(db), target));

  const resolveQuotaAwareSeat = (input: QuotaAwareSeatInput) =>
    resolveFor(input.target).pipe(
      Effect.map((tiers) =>
        pickQuotaAwareSeat({
          tiers,
          size: input.size,
          limits: input.limits,
          minRemainingPercent: Math.max(
            input.minRemainingPercent ?? DEFAULT_MIN_REMAINING_PERCENT,
            readModelStackPolicy(db)?.minSeatRemainingPercent ?? 0,
          ),
          ...omitUndefined({ eligible: input.eligible }),
        }),
      ),
    );

  return {
    getAll,
    setScope,
    setEnabled,
    getGlobalSyncSnapshot,
    applySyncedGlobal,
    resolveFor,
    resolveQuotaAwareSeat,
  };
});

export const layer = Layer.effect(ModelTierService, make);
