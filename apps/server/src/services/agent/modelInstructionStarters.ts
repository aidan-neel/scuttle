import type { ModelInstructionsProvider } from "@scuttle/contracts";
import antigravity from "./modelInstructionStarters/antigravity.txt" with { type: "text" };
import claude from "./modelInstructionStarters/claude.txt" with { type: "text" };
import codex from "./modelInstructionStarters/codex.txt" with { type: "text" };
import muse from "./modelInstructionStarters/muse.txt" with { type: "text" };
import opencode from "./modelInstructionStarters/opencode.txt" with { type: "text" };

export const MODEL_INSTRUCTION_STARTERS: Readonly<Record<ModelInstructionsProvider, string>> = {
  claude,
  codex,
  antigravity,
  muse,
  opencode,
};
