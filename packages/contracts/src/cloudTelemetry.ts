import * as Schema from "effect/Schema";
import { AccountHash, OsPlatform } from "./cloud.ts";

/**
 * The whole telemetry contract. Decode with `strictParseOptions` so a field outside this list
 * (a prompt, a path, an email, a raw user id) fails the request instead of being dropped.
 */
export const TELEMETRY_MAX_EVENTS = 100;

export const TELEMETRY_MAX_BODY_BYTES = 64 * 1024;

const Count = Schema.Number.check(
  Schema.isInt(),
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(1_000_000_000),
);

const DurationMs = Schema.Number.check(
  Schema.isInt(),
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(7 * 24 * 60 * 60 * 1000),
);

const CostUsd = Schema.Number.check(
  Schema.isFinite(),
  Schema.isGreaterThanOrEqualTo(0),
  Schema.isLessThanOrEqualTo(10_000),
);

/**
 * Provider and model ids become Prometheus labels. Lower case with no `/`, `:` or `@`, so a
 * local path, an email or a fine-tune id with an org name can't pass.
 */
export const TelemetryLabel = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9._-]{0,63}$/));

const KNOWN_MODEL_FAMILY =
  /^(claude|sonnet|opus|haiku|fable|gpt|o[1-9]|codex|gemini|gemma|grok|llama|qwen|deepseek|mistral|mixtral|codestral|devstral|kimi|glm|minimax|swe|phi|command)([._-][a-z0-9._-]{0,56})?$/;

/** A user-configured model id can name a file or an org, so only known public families pass. */
export const telemetryModelLabel = (model: string): string => {
  const normalized = model.trim().toLowerCase();

  return KNOWN_MODEL_FAMILY.test(normalized) ? normalized : "other";
};

export const InstallId = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/),
);
export type InstallId = typeof InstallId.Type;

const AppVersion = Schema.String.check(Schema.isPattern(/^[0-9A-Za-z.+-]{1,32}$/));

const Timestamp = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/),
);

const common = {
  installId: InstallId,
  appVersion: AppVersion,
  osPlatform: OsPlatform,
  isDesktop: Schema.Boolean,
  timestamp: Timestamp,
  accountHash: Schema.optionalKey(AccountHash),
};

export const TurnCompletedEvent = Schema.Struct({
  eventType: Schema.Literal("turn_completed"),
  ...common,
  provider: TelemetryLabel,
  model: TelemetryLabel,
  inputTokens: Count,
  outputTokens: Count,
  cacheReadTokens: Count,
  cacheWriteTokens: Count,
  durationMs: DurationMs,
  costUsd: Schema.optionalKey(CostUsd),
});
export type TurnCompletedEvent = typeof TurnCompletedEvent.Type;

export const AppStartedEvent = Schema.Struct({
  eventType: Schema.Literal("app_started"),
  ...common,
});
export type AppStartedEvent = typeof AppStartedEvent.Type;

export const TelemetryEvent = Schema.Union([TurnCompletedEvent, AppStartedEvent]);
export type TelemetryEvent = typeof TelemetryEvent.Type;

export const TelemetryBatch = Schema.Struct({
  events: Schema.Array(TelemetryEvent).check(Schema.isBetweenLength(1, TELEMETRY_MAX_EVENTS)),
});
export type TelemetryBatch = typeof TelemetryBatch.Type;

export const TelemetryBatchResponse = Schema.Struct({ accepted: Schema.Number });
export type TelemetryBatchResponse = typeof TelemetryBatchResponse.Type;
