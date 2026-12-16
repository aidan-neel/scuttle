import * as Schema from "effect/Schema";

export const GLOBAL_AGENT_CONTEXT_MAX_CHARS = 32_000;

export const GlobalAgentContext = Schema.Struct({
  content: Schema.String,
  updatedAt: Schema.NullOr(Schema.String),
});
export type GlobalAgentContext = typeof GlobalAgentContext.Type;

export const UpdateGlobalAgentContextMode = Schema.Literals(["replace", "append"]);
export type UpdateGlobalAgentContextMode = typeof UpdateGlobalAgentContextMode.Type;

export const UpdateGlobalAgentContextInput = Schema.Struct({
  content: Schema.String.check(Schema.isMaxLength(GLOBAL_AGENT_CONTEXT_MAX_CHARS)),
  mode: Schema.optionalKey(UpdateGlobalAgentContextMode),
});
export type UpdateGlobalAgentContextInput = typeof UpdateGlobalAgentContextInput.Type;
