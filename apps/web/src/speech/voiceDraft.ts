import { readComposerDraft, saveComposerDraft } from "@/components/home/composerDrafts.ts";
import { joinDictation } from "./voiceModel.ts";

export function appendDictationToDraft(draftKey: string, text: string): void {
  const saved = readComposerDraft(draftKey) ?? "";
  saveComposerDraft(draftKey, `${saved}${joinDictation(saved, text)}`);
}

export type DraftPlace =
  | { readonly kind: "home" }
  | { readonly kind: "thread"; readonly threadId: string }
  | { readonly kind: "agent"; readonly agentId: string };

export function draftPlace(draftKey: string): DraftPlace | null {
  if (draftKey === "home") return { kind: "home" };
  const separator = draftKey.indexOf(":");
  const id = draftKey.slice(separator + 1);
  if (separator < 0 || id.length === 0) return null;
  const scope = draftKey.slice(0, separator);
  if (scope === "thread") return { kind: "thread", threadId: id };
  return scope === "agent" ? { kind: "agent", agentId: id } : null;
}
