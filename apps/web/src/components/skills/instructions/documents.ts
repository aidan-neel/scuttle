import type { ModelInstructionsProvider } from "@scuttle/contracts";

export type InstructionDocumentId = "standards" | ModelInstructionsProvider;

/** An unsaved edit, with the saved text it started from. */
export interface InstructionDraft {
  readonly source: string;
  readonly value: string;
}

/** Null once the text matches what is saved again. */
export const editedDraft = (
  draft: InstructionDraft | null,
  saved: string,
  value: string,
): InstructionDraft | null => (value === saved ? null : { source: draft?.source ?? saved, value });

export type InstructionDrafts = Partial<Record<InstructionDocumentId, InstructionDraft>>;

export interface ModelProfile {
  readonly provider: ModelInstructionsProvider;
  readonly name: string;
  /** The model family, where the provider's own name does not say it. */
  readonly family: string | null;
}

export const MODEL_PROFILES: ReadonlyArray<ModelProfile> = [
  { provider: "claude", name: "Claude", family: null },
  { provider: "codex", name: "Codex", family: "GPT" },
  { provider: "antigravity", name: "Antigravity", family: "Gemini" },
  { provider: "muse", name: "Muse Code", family: null },
  { provider: "opencode", name: "OpenCode", family: "DeepSeek" },
];
