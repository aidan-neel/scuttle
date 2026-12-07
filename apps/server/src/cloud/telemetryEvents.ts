import {
  type AppStartedEvent,
  strictParseOptions,
  TelemetryEvent,
  TelemetryLabel,
  telemetryModelLabel,
  type ThreadTurn,
  type TurnCompletedEvent,
} from "@scuttle/contracts";
import * as Schema from "effect/Schema";

export interface TelemetryContext {
  readonly installId: string;
  readonly accountHash: string | null;
  readonly appVersion: string;
  readonly osPlatform: "darwin" | "linux" | "win32" | "other";
  readonly isDesktop: boolean;
  readonly now: Date;
}

const MAX_COST_USD = 10_000;

const isLabel = Schema.is(TelemetryLabel);
const decodeEvent = Schema.decodeUnknownOption(TelemetryEvent);

export const osPlatformOf = (platform: string): TelemetryContext["osPlatform"] =>
  platform === "darwin" || platform === "linux" || platform === "win32" ? platform : "other";

const label = (value: string) => (isLabel(value) ? value : "other");

const count = (value: number | undefined) =>
  value === undefined || !Number.isFinite(value) ? 0 : Math.max(0, Math.round(value));

const turnDurationMs = (turn: ThreadTurn): number => {
  if (turn.durationMs !== undefined) return count(turn.durationMs);
  if (turn.completedAt === undefined) return 0;

  return count(Date.parse(turn.completedAt) - Date.parse(turn.startedAt));
};

const commonFields = (context: TelemetryContext) => ({
  installId: context.installId,
  appVersion: context.appVersion,
  osPlatform: context.osPlatform,
  isDesktop: context.isDesktop,
  timestamp: context.now.toISOString().replace(/\.\d{3}Z$/, "Z"),
  ...(context.accountHash === null ? {} : { accountHash: context.accountHash }),
});

export const appStartedEvent = (context: TelemetryContext): AppStartedEvent | null => {
  const decoded = decodeEvent(
    { eventType: "app_started", ...commonFields(context) },
    strictParseOptions,
  );

  return decoded._tag === "Some" && decoded.value.eventType === "app_started"
    ? decoded.value
    : null;
};

/** Reads only token counts, timings, cost, and the provider kind and model; never message text. */
export const turnCompletedEvent = (
  turn: ThreadTurn,
  context: TelemetryContext,
): TurnCompletedEvent | null => {
  const { usage } = turn;
  const costUsd =
    turn.costUsd !== undefined &&
    Number.isFinite(turn.costUsd) &&
    turn.costUsd >= 0 &&
    turn.costUsd <= MAX_COST_USD
      ? { costUsd: turn.costUsd }
      : {};
  const decoded = decodeEvent(
    {
      eventType: "turn_completed",
      ...commonFields(context),
      provider: label(turn.modelSelection.providerKind),
      model: telemetryModelLabel(turn.modelSelection.model),
      inputTokens: count(usage?.inputTokens),
      outputTokens: count(usage?.outputTokens),
      cacheReadTokens: count(usage?.cacheReadTokens),
      cacheWriteTokens: count(usage?.cacheCreationTokens),
      durationMs: turnDurationMs(turn),
      ...costUsd,
    },
    strictParseOptions,
  );

  return decoded._tag === "Some" && decoded.value.eventType === "turn_completed"
    ? decoded.value
    : null;
};
