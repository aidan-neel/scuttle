import { omitUndefined } from "@scuttle/shared/object";
import type { Database } from "bun:sqlite";
import {
  type ApplyModelStackSyncResult,
  type GlobalModelStackSyncSnapshot,
  type ModelSelection,
  reviewGroupError,
  ModelTierConfig,
  type ModelTierScope,
  type ModelTierSize,
  modelTierScopeKey,
  normalizeModelTierConfig,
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
import { recordModelStackEdit } from "./modelStackChanges.ts";
import { diffModelTierConfig } from "./modelStackDiff.ts";
import { pickQuotaAwareSeat, type SeatQuotaDecision } from "./usage/limits/quotaFallback.ts";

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

interface ModelTierRow {
  readonly scope_key: string;
  readonly scope_kind: string;
  readonly target_id: string | null;
  readonly config_json: string;
}

const decodeConfig = Schema.decodeUnknownOption(ModelTierConfig);

const ENABLED_META_KEY = "model_stack.enabled";
const GLOBAL_UPDATED_AT_META_KEY = "model_stack.global_updated_at";

const readMeta = (db: Database, key: string): string | null =>
  db
    .query<{ readonly value: string }, [string]>("SELECT value FROM scuttle_meta WHERE key = ?")
    .get(key)?.value ?? null;

const writeMeta = (db: Database, key: string, value: string): void => {
  db.prepare(
    "INSERT INTO scuttle_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(key, value);
};

export const readModelStackEnabled = (db: Database): boolean =>
  readMeta(db, ENABLED_META_KEY) === "1";

export const readGlobalModelStackUpdatedAt = (db: Database): string | null =>
  readMeta(db, GLOBAL_UPDATED_AT_META_KEY);

const touchGlobalUpdatedAt = (db: Database, updatedAt: string): void => {
  writeMeta(db, GLOBAL_UPDATED_AT_META_KEY, updatedAt);
};

export const writeModelStackEnabled = (
  db: Database,
  enabled: boolean,
  updatedAt: string = new Date().toISOString(),
): void => {
  const before = readModelStackEnabled(db);
  if (before !== enabled)
    recordModelStackEdit(db, { kind: "enabled", before, after: enabled }, null);
  writeMeta(db, ENABLED_META_KEY, enabled ? "1" : "0");
  touchGlobalUpdatedAt(db, updatedAt);
};

const parseConfigJson = (raw: string): ModelTierConfig => {
  try {
    const parsed: unknown = JSON.parse(raw);
    const decoded = decodeConfig(parsed);
    return decoded._tag === "Some" ? normalizeModelTierConfig(decoded.value) : {};
  } catch {
    return {};
  }
};

const isConfigEmpty = (config: ModelTierConfig): boolean =>
  !config.customRoles?.length &&
  config.budget === undefined &&
  config.medium === undefined &&
  config.high === undefined &&
  config.ultra === undefined &&
  (config.panel === undefined || config.panel.length === 0) &&
  (config.council === undefined || config.council.length === 0);

const sanitizeConfig = (config: ModelTierConfig): ModelTierConfig =>
  normalizeModelTierConfig(config);

const readScopeConfig = (db: Database, scopeKey: string): ModelTierConfig => {
  const row = db
    .query<{ readonly config_json: string }, [string]>(
      "SELECT config_json FROM model_tier_configs WHERE scope_key = ?",
    )
    .get(scopeKey);
  return row ? sanitizeConfig(parseConfigJson(row.config_json)) : {};
};

export const readScopedModelTierConfigs = (db: Database): ScopedModelTierConfigs => {
  const rows = db
    .query<ModelTierRow, []>(
      "SELECT scope_key, scope_kind, target_id, config_json FROM model_tier_configs",
    )
    .all();

  let global: ModelTierConfig = {};
  const projects: Record<string, ModelTierConfig> = {};
  const agents: Record<string, ModelTierConfig> = {};

  for (const row of rows) {
    const cfg = sanitizeConfig(parseConfigJson(row.config_json));
    if (isConfigEmpty(cfg)) continue;
    if (row.scope_kind === "global") {
      global = cfg;
    } else if (row.scope_kind === "project" && row.target_id) {
      projects[row.target_id] = cfg;
    } else if (row.scope_kind === "agent" && row.target_id) {
      agents[row.target_id] = cfg;
    }
  }

  return { enabled: readModelStackEnabled(db), global, projects, agents };
};

export const readGlobalModelStackSnapshot = (db: Database): GlobalModelStackSyncSnapshot => {
  const all = readScopedModelTierConfigs(db);
  return {
    enabled: all.enabled,
    global: all.global,
    updatedAt: readGlobalModelStackUpdatedAt(db),
  };
};

export const writeModelTierScope = (
  db: Database,
  scope: ModelTierScope,
  config: ModelTierConfig,
  updatedAt: string = new Date().toISOString(),
): ScopedModelTierConfigs => {
  const scopeKey = modelTierScopeKey(scope);
  const cleaned = sanitizeConfig(config);
  const targetId =
    scope.kind === "project" ? scope.projectId : scope.kind === "agent" ? scope.agentId : null;
  const before = readScopeConfig(db, scopeKey);
  if (diffModelTierConfig(before, cleaned).length > 0)
    recordModelStackEdit(
      db,
      { kind: "tiers", scope: scope.kind, before, after: cleaned },
      targetId,
    );
  if (isConfigEmpty(cleaned)) {
    db.prepare("DELETE FROM model_tier_configs WHERE scope_key = ?").run(scopeKey);
  } else {
    db.prepare(
      `INSERT INTO model_tier_configs (scope_key, scope_kind, target_id, config_json, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(scope_key) DO UPDATE SET
         config_json = excluded.config_json,
         updated_at = excluded.updated_at`,
    ).run(scopeKey, scope.kind, targetId, JSON.stringify(cleaned), updatedAt);
  }
  if (scope.kind === "global") touchGlobalUpdatedAt(db, updatedAt);
  return readScopedModelTierConfigs(db);
};

export const applySyncedGlobalModelStack = (
  db: Database,
  incoming: GlobalModelStackSyncSnapshot,
): ApplyModelStackSyncResult => {
  const localUpdatedAt = readGlobalModelStackUpdatedAt(db);
  const incomingUpdatedAt = incoming.updatedAt;
  if (
    incomingUpdatedAt === null ||
    (localUpdatedAt !== null && incomingUpdatedAt <= localUpdatedAt)
  ) {
    return {
      applied: false,
      snapshot: readGlobalModelStackSnapshot(db),
      modelTiers: readScopedModelTierConfigs(db),
    };
  }

  writeModelStackEnabled(db, incoming.enabled, incomingUpdatedAt);
  const modelTiers = writeModelTierScope(
    db,
    { kind: "global" },
    incoming.global,
    incomingUpdatedAt,
  );
  return {
    applied: true,
    snapshot: readGlobalModelStackSnapshot(db),
    modelTiers,
  };
};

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
          ...omitUndefined({
            minRemainingPercent: input.minRemainingPercent,
            eligible: input.eligible,
          }),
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
