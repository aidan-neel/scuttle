import { ProviderId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";
import { ProviderKind } from "./provider.ts";

export const USAGE_LIMIT_WARNING_PERCENT = 80;
export const USAGE_LIMIT_DANGER_PERCENT = 95;

export const UsageLimitStatus = Schema.Literals(["ok", "warning", "exhausted", "unavailable"]);
export type UsageLimitStatus = typeof UsageLimitStatus.Type;

export const UsageLimitWindowKind = Schema.Literals(["session", "weekly", "monthly", "other"]);
export type UsageLimitWindowKind = typeof UsageLimitWindowKind.Type;

const Percent = Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 100 }));

export const UsageLimitWindow = Schema.Struct({
  id: Schema.String,
  kind: UsageLimitWindowKind,
  label: Schema.String,
  usedPercent: Percent,
  remainingPercent: Percent,
  resetsAt: Schema.optionalKey(Schema.String),
  windowMinutes: Schema.optionalKey(Schema.Number),
  models: Schema.optionalKey(Schema.Array(Schema.String)),
  status: UsageLimitStatus,
});
export type UsageLimitWindow = typeof UsageLimitWindow.Type;

export const UsageLimitSource = Schema.Literals(["stream", "probe", "local"]);
export type UsageLimitSource = typeof UsageLimitSource.Type;

export const ProviderUsageLimitSnapshot = Schema.Struct({
  providerId: ProviderId,
  providerKind: ProviderKind,
  providerName: Schema.String,
  status: UsageLimitStatus,
  source: UsageLimitSource,
  windows: Schema.Array(UsageLimitWindow),
  message: Schema.optionalKey(Schema.String),
  updatedAt: Schema.String,
});
export type ProviderUsageLimitSnapshot = typeof ProviderUsageLimitSnapshot.Type;

export const UsageLimitsReport = Schema.Struct({
  providers: Schema.Array(ProviderUsageLimitSnapshot),
  generatedAt: Schema.String,
});
export type UsageLimitsReport = typeof UsageLimitsReport.Type;

export const UsageLimitsUpdatedEvent = Schema.Struct({
  kind: Schema.Literals(["usageLimits.updated"]),
  snapshot: ProviderUsageLimitSnapshot,
});

export const clampPercent = (value: number): number =>
  Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 0;

export const usageLimitWindowStatus = (usedPercent: number): UsageLimitStatus => {
  if (usedPercent >= 100) return "exhausted";
  if (usedPercent >= USAGE_LIMIT_WARNING_PERCENT) return "warning";
  return "ok";
};

const STATUS_RANK = { unavailable: 0, ok: 1, warning: 2, exhausted: 3 } as const satisfies Record<
  UsageLimitStatus,
  number
>;

export const worstUsageLimitStatus = (windows: ReadonlyArray<UsageLimitWindow>): UsageLimitStatus =>
  windows.reduce<UsageLimitStatus>(
    (worst, window) => (STATUS_RANK[window.status] > STATUS_RANK[worst] ? window.status : worst),
    windows.length === 0 ? "unavailable" : "ok",
  );

/** A window whose reset has passed no longer limits anything. */
export const settleUsageLimitWindow = (
  window: UsageLimitWindow,
  nowMs: number,
): UsageLimitWindow => {
  const resetMs = window.resetsAt === undefined ? Number.NaN : Date.parse(window.resetsAt);
  if (!(resetMs <= nowMs)) return window;
  const { resetsAt: _expired, ...rest } = window;
  return { ...rest, usedPercent: 0, remainingPercent: 100, status: "ok" };
};

/** A window with `models` limits only model ids containing one of those fragments. */
export const windowLimitsModel = (window: UsageLimitWindow, model: string): boolean => {
  if (window.models === undefined) return true;
  const id = model.slice(model.lastIndexOf("/") + 1).toLowerCase();

  return window.models.some((fragment) => id.includes(fragment));
};

export const mostConstrainedWindow = (
  windows: ReadonlyArray<UsageLimitWindow>,
): UsageLimitWindow | undefined =>
  windows.reduce<UsageLimitWindow | undefined>(
    (most, window) => (most === undefined || window.usedPercent > most.usedPercent ? window : most),
    undefined,
  );
