export interface TextDraft {
  readonly base: string;
  readonly text: string;
}

export type DraftSave =
  | { readonly kind: "unchanged" }
  | { readonly kind: "save"; readonly text: string }
  | { readonly kind: "conflict"; readonly theirs: string; readonly mine: string };

export const startDraft = (current: string): TextDraft => ({ base: current, text: current });

export const hasConflict = (draft: TextDraft, current: string): boolean =>
  draft.base !== current && draft.text !== current;

export const decideDraftSave = (draft: TextDraft, current: string): DraftSave => {
  if (draft.text === current) return { kind: "unchanged" };
  if (draft.base !== current) return { kind: "conflict", theirs: current, mine: draft.text };
  return { kind: "save", text: draft.text };
};

export const rebaseDraft = (draft: TextDraft, current: string): TextDraft => ({
  base: current,
  text: draft.text,
});

export interface DraftStore {
  readonly get: (id: string) => TextDraft | undefined;
  readonly set: (id: string, draft: TextDraft) => void;
  readonly delete: (id: string) => void;
}

export const createDraftStore = (limit = 50): DraftStore => {
  const drafts = new Map<string, TextDraft>();
  return {
    get: (id) => drafts.get(id),
    set: (id, draft) => {
      drafts.delete(id);
      drafts.set(id, draft);
      while (drafts.size > limit) {
        const oldest = drafts.keys().next().value;
        if (oldest === undefined) break;
        drafts.delete(oldest);
      }
    },
    delete: (id) => {
      drafts.delete(id);
    },
  };
};

export const descriptionDrafts = createDraftStore();

export const decideTitleCommit = (draft: string, base: string, current: string): string | null => {
  const trimmed = draft.trim();
  return trimmed.length === 0 || trimmed === base || trimmed === current ? null : trimmed;
};
