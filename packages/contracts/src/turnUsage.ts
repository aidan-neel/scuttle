import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";

export const CONTEXT_BREAKDOWN_KEYS = [
  "system",
  "tools",
  "rules",
  "skills",
  "mcp",
  "environment",
  "conversation",
  "unattributed",
] as const;
export type ContextBreakdownKey = (typeof CONTEXT_BREAKDOWN_KEYS)[number];

const contextFields = {
  system: Schema.Number,
  tools: Schema.Number,
  rules: Schema.Number,
  skills: Schema.Number,
  mcp: Schema.Number,
  environment: Schema.Number,
  conversation: Schema.Number,
};

/** Where a session's context tokens went. The buckets sum to the turn's context occupancy. */
export const ContextBreakdown = Schema.Struct({
  ...contextFields,
  unattributed: Schema.optionalKey(Schema.Number),
}).pipe(
  Schema.decodeTo(Schema.Struct({ ...contextFields, unattributed: Schema.Number }), {
    // Older machines counted all unknown context as system tokens.
    decode: SchemaGetter.transform(({ unattributed, ...fields }) =>
      unattributed === undefined
        ? { ...fields, system: 0, unattributed: fields.system }
        : { ...fields, unattributed },
    ),
    encode: SchemaGetter.passthroughSubtype(),
  }),
);
export type ContextBreakdown = typeof ContextBreakdown.Type;

export const TurnUsage = Schema.Struct({
  /** Session occupancy. This snapshot carries no billable counts. */
  contextTokens: Schema.optionalKey(Schema.Number),
  inputTokens: Schema.Number,
  outputTokens: Schema.Number,
  cacheReadTokens: Schema.optionalKey(Schema.Number),
  cacheMeasuredTokens: Schema.optionalKey(Schema.Number),
  cacheCreation1hTokens: Schema.optionalKey(Schema.Number),
  cacheCreationTokens: Schema.optionalKey(Schema.Number),
  contextWindowTokens: Schema.optionalKey(Schema.Number),
  /** Context the turn's first request held, before any tool output joined it. */
  startContextTokens: Schema.optionalKey(Schema.Number),
  contextBreakdown: Schema.optionalKey(ContextBreakdown),
});
export type TurnUsage = typeof TurnUsage.Type;
