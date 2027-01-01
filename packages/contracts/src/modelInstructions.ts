import * as Schema from "effect/Schema";
import type { ProviderKind } from "./provider.ts";

export const MODEL_INSTRUCTIONS_MAX_CHARS = 32_000;

/** The providers that have their own model instructions. */
export const ModelInstructionsProvider = Schema.Literals([
  "claude",
  "codex",
  "antigravity",
  "muse",
  "opencode",
]);
export type ModelInstructionsProvider = typeof ModelInstructionsProvider.Type;

export const MODEL_INSTRUCTIONS_PROVIDERS: ReadonlyArray<ModelInstructionsProvider> =
  ModelInstructionsProvider.literals;

/** The profile a provider's sessions use, or null for providers without one. */
export const modelInstructionsProviderFor = (
  kind: ProviderKind,
): ModelInstructionsProvider | null =>
  MODEL_INSTRUCTIONS_PROVIDERS.find((provider) => provider === kind) ?? null;

export const ModelInstructions = Schema.Struct({
  provider: ModelInstructionsProvider,
  content: Schema.String,
  starter: Schema.String,
  /** True once the content is the user's own instead of the starter. */
  customized: Schema.Boolean,
  enabled: Schema.Boolean,
  updatedAt: Schema.NullOr(Schema.String),
});
export type ModelInstructions = typeof ModelInstructions.Type;

export const ModelInstructionsList = Schema.Array(ModelInstructions);
export type ModelInstructionsList = typeof ModelInstructionsList.Type;

export const UpdateModelInstructionsInput = Schema.Struct({
  content: Schema.optionalKey(
    Schema.String.check(Schema.isMaxLength(MODEL_INSTRUCTIONS_MAX_CHARS)),
  ),
  enabled: Schema.optionalKey(Schema.Boolean),
});
export type UpdateModelInstructionsInput = typeof UpdateModelInstructionsInput.Type;
