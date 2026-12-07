import {
  clampPercent,
  type ProviderConfig,
  type UsageLimitWindow,
  type UsageLimitWindowKind,
  usageLimitWindowStatus,
} from "@scuttle/contracts";

export const SESSION_MINUTES = 5 * 60;
export const WEEK_MINUTES = 7 * 24 * 60;
const MONTH_MINUTES = 30 * 24 * 60;

export type LimitProbeResult =
  | {
      readonly kind: "windows";
      readonly source: "probe" | "local";
      readonly windows: ReadonlyArray<UsageLimitWindow>;
    }
  | { readonly kind: "unavailable"; readonly message: string };

export interface LimitProbeContext {
  readonly config: ProviderConfig;
  readonly homeDir: string | undefined;
  readonly fetch: typeof fetch;
  readonly nowMs: number;
  readonly signal: AbortSignal;
}

export type LimitProbe = (context: LimitProbeContext) => Promise<LimitProbeResult>;

export const unavailable = (message: string): LimitProbeResult => ({
  kind: "unavailable",
  message,
});

export const kindForMinutes = (minutes: number): UsageLimitWindowKind => {
  if (minutes >= MONTH_MINUTES) return "monthly";
  if (minutes >= WEEK_MINUTES) return "weekly";
  return "session";
};

export const labelForMinutes = (minutes: number): string => {
  if (minutes % (24 * 60) === 0) return `${minutes / (24 * 60)}d`;
  if (minutes % 60 === 0) return `${minutes / 60}h`;
  return `${minutes}m`;
};

export const isoFromEpochSeconds = (value: unknown): string | undefined => {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return undefined;
  const date = new Date(value * 1000);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
};

export const isoFromString = (value: unknown): string | undefined => {
  if (typeof value !== "string" || value.length === 0) return undefined;
  const ms = Date.parse(value);
  return Number.isNaN(ms) ? undefined : new Date(ms).toISOString();
};

export const makeLimitWindow = (input: {
  readonly id: string;
  readonly usedPercent: number;
  readonly windowMinutes?: number | undefined;
  readonly label?: string | undefined;
  readonly kind?: UsageLimitWindowKind | undefined;
  readonly resetsAt?: string | undefined;
  readonly models?: ReadonlyArray<string> | undefined;
}): UsageLimitWindow => {
  const usedPercent = clampPercent(input.usedPercent);
  const minutes = input.windowMinutes;
  const kind = input.kind ?? (minutes === undefined ? "other" : kindForMinutes(minutes));
  const label = input.label ?? (minutes === undefined ? input.id : labelForMinutes(minutes));

  return {
    id: input.id,
    kind,
    label,
    usedPercent,
    remainingPercent: 100 - usedPercent,
    status: usageLimitWindowStatus(usedPercent),
    ...(input.resetsAt === undefined ? {} : { resetsAt: input.resetsAt }),
    ...(minutes === undefined ? {} : { windowMinutes: minutes }),
    ...(input.models === undefined ? {} : { models: [...input.models] }),
  };
};

export const mergeLimitWindows = (
  previous: ReadonlyArray<UsageLimitWindow>,
  updates: ReadonlyArray<UsageLimitWindow>,
): ReadonlyArray<UsageLimitWindow> => {
  const merged = new Map(previous.map((window) => [window.id, window]));
  for (const window of updates) merged.set(window.id, window);

  return [...merged.values()];
};
