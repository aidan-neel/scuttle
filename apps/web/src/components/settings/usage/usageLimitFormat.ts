import {
  mostConstrainedWindow,
  type ProviderUsageLimitSnapshot,
  USAGE_LIMIT_DANGER_PERCENT,
  USAGE_LIMIT_WARNING_PERCENT,
  type UsageLimitWindow,
  windowLimitsModel,
} from "@scuttle/contracts";

export const COMPOSER_QUOTA_CHIP_PERCENT = 75;

export type QuotaTone = "ok" | "warning" | "danger";

export const quotaTone = (usedPercent: number): QuotaTone => {
  if (usedPercent >= USAGE_LIMIT_DANGER_PERCENT) return "danger";
  if (usedPercent >= USAGE_LIMIT_WARNING_PERCENT) return "warning";
  return "ok";
};

export const formatQuotaPercent = (percent: number): string => `${Math.round(percent)}%`;

const MINUTE_MS = 60_000;

export const formatResetCountdown = (
  resetsAt: string | undefined,
  nowMs: number,
): string | null => {
  if (resetsAt === undefined) return null;
  const resetMs = Date.parse(resetsAt);
  if (Number.isNaN(resetMs)) return null;

  const minutes = Math.ceil((resetMs - nowMs) / MINUTE_MS);
  if (minutes <= 0) return "Resets now";
  if (minutes < 60) return `Resets in ${minutes}m`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `Resets in ${hours}h ${minutes % 60}m`;

  return `Resets in ${Math.floor(hours / 24)}d ${hours % 24}h`;
};

/** The window the composer warns about: the fullest one limiting this model, once it nears its cap. */
export const composerQuotaWindow = (
  snapshot: ProviderUsageLimitSnapshot | undefined,
  model: string,
  thresholdPercent = COMPOSER_QUOTA_CHIP_PERCENT,
): UsageLimitWindow | undefined => {
  const applicable = (snapshot?.windows ?? []).filter((window) => windowLimitsModel(window, model));
  const window = mostConstrainedWindow(applicable);

  return window !== undefined && window.usedPercent >= thresholdPercent ? window : undefined;
};
