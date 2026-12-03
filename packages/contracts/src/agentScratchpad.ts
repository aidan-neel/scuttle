import { AgentId } from "@scuttle/shared/ids";
import * as Schema from "effect/Schema";

export const SCRATCHPAD_MAX_CHARS = 8_000;

/** A Bot's working notes, kept across session epochs. */
export const AgentScratchpad = Schema.Struct({
  agentId: AgentId,
  content: Schema.String,
  updatedAt: Schema.optionalKey(Schema.String),
});
export type AgentScratchpad = typeof AgentScratchpad.Type;

export const ScratchpadWriteMode = Schema.Literals(["replace", "append"]);
export type ScratchpadWriteMode = typeof ScratchpadWriteMode.Type;

export const WriteScratchpadInput = Schema.Struct({
  content: Schema.String.check(Schema.isMaxLength(SCRATCHPAD_MAX_CHARS)),
  mode: Schema.optionalKey(ScratchpadWriteMode),
});
export type WriteScratchpadInput = typeof WriteScratchpadInput.Type;
