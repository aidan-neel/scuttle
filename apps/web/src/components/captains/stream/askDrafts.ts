import type { AnswerThreadAskRequest, ThreadAsk } from "@scuttle/contracts";
import type { ThreadAskId } from "@scuttle/shared/ids";

export type AskDraft =
  | { readonly kind: "option"; readonly optionId: string }
  | { readonly kind: "text"; readonly text: string };

export type AskDrafts = ReadonlyMap<ThreadAskId, AskDraft>;

export const recommendedOptionId = (ask: ThreadAsk): string | null =>
  ask.options.find((option) => option.id === ask.recommendedOptionId)?.id ??
  ask.options.find((option) => option.recommended === true)?.id ??
  null;

/** What the dock shows for an ask: the saved draft, else the recommended option. */
export const draftFor = (ask: ThreadAsk, drafts: AskDrafts): AskDraft | null => {
  const saved = drafts.get(ask.id);
  if (saved !== undefined) return saved;
  const optionId = recommendedOptionId(ask);
  return optionId === null ? null : { kind: "option", optionId };
};

export const withDraft = (
  drafts: AskDrafts,
  askId: ThreadAskId,
  draft: AskDraft | null,
): AskDrafts => {
  const next = new Map(drafts);
  if (draft === null) next.delete(askId);
  else next.set(askId, draft);
  return next;
};

export const answerRequest = (draft: AskDraft | null): AnswerThreadAskRequest | null => {
  if (draft === null) return null;
  if (draft.kind === "option") return { action: "answer", selectedOptionId: draft.optionId };
  const text = draft.text.trim();
  return text === "" ? null : { action: "answer", freeTextAnswer: text };
};

/** The ask to show once `askId` is resolved: the one after it, else the one before. */
export const askAfter = (
  asks: ReadonlyArray<ThreadAsk>,
  askId: ThreadAskId,
): ThreadAskId | null => {
  const index = asks.findIndex((ask) => ask.id === askId);
  return (asks[index + 1] ?? asks[index - 1])?.id ?? null;
};
