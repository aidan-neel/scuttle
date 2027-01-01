import {
  mostConstrainedWindow,
  type ProviderUsageLimitSnapshot,
  USAGE_LIMIT_DANGER_PERCENT,
  settleUsageLimitWindow,
  USAGE_LIMIT_WARNING_PERCENT,
  type UsageLimitWindow,
  type UsageLimitWindowKind,
  windowLimitsModel,
  worstUsageLimitStatus,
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

const formatTimeUntil = (iso: string | undefined, nowMs: number): string | null => {
  if (iso === undefined) return null;
  const untilMs = Date.parse(iso);
  if (Number.isNaN(untilMs)) return null;

  const minutes = Math.ceil((untilMs - nowMs) / MINUTE_MS);
  if (minutes <= 0) return "now";
  if (minutes < 60) return `in ${minutes}m`;

  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `in ${hours}h ${minutes % 60}m`;

  return `in ${Math.floor(hours / 24)}d ${hours % 24}h`;
};

export const formatResetCountdown = (
  resetsAt: string | undefined,
  nowMs: number,
): string | null => {
  const until = formatTimeUntil(resetsAt, nowMs);
  return until === null ? null : `Resets ${until}`;
};

export const formatRunsOut = (runsOutAt: string | undefined, nowMs: number): string | null => {
  const until = formatTimeUntil(runsOutAt, nowMs);
  return until === null ? null : `Runs out ${until}`;
};

export const formatRemaining = (window: UsageLimitWindow): string =>
  window.status === "exhausted"
    ? "None left"
    : `${formatQuotaPercent(window.remainingPercent)} left`;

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

const WINDOW_KIND_TITLE: Record<UsageLimitWindowKind, string | null> = {
  session: "Session",
  weekly: "Weekly",
  monthly: "Monthly",
  other: null,
};

/** A readable name for the window; the provider's short label stays alongside as its tag. */
export const limitWindowTitle = (window: UsageLimitWindow): string =>
  WINDOW_KIND_TITLE[window.kind] ?? window.label;

const DAY_MS = 86_400_000;
const RESET_TIME_FORMAT = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
});
const RESET_DAY_FORMAT = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  hour: "numeric",
  minute: "2-digit",
});

export const formatResetTime = (resetsAt: string | undefined, nowMs: number): string | null => {
  if (resetsAt === undefined) return null;
  const resetMs = Date.parse(resetsAt);
  if (Number.isNaN(resetMs) || resetMs <= nowMs) return null;

  return resetMs - nowMs < DAY_MS
    ? RESET_TIME_FORMAT.format(resetMs)
    : RESET_DAY_FORMAT.format(resetMs);
};

/** Applies resets that passed since the report arrived, so a lapsed window reads as full. */
export const settleProviderLimits = (
  snapshot: ProviderUsageLimitSnapshot,
  nowMs: number,
): ProviderUsageLimitSnapshot => {
  if (snapshot.windows.length === 0) return snapshot;
  const windows = snapshot.windows.map((window) => settleUsageLimitWindow(window, nowMs));

  return { ...snapshot, windows, status: worstUsageLimitStatus(windows) };
};

export interface ProviderLimitGroups {
  readonly metered: ReadonlyArray<ProviderUsageLimitSnapshot>;
  readonly unmetered: ReadonlyArray<ProviderUsageLimitSnapshot>;
}

export const groupProviderLimits = (
  providers: ReadonlyArray<ProviderUsageLimitSnapshot>,
): ProviderLimitGroups => ({
  metered: providers.filter((snapshot) => snapshot.windows.length > 0),
  unmetered: providers.filter((snapshot) => snapshot.windows.length === 0),
});
