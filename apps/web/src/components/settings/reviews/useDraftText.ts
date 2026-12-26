import { useState } from "react";

export interface DraftText {
  readonly value: string;
  readonly edit: (value: string) => void;
  readonly commit: () => void;
}

/** Shows `saved` until edited, then hands the edit to `save` once the field is left. */
export function useDraftText(saved: string, save: (value: string) => void): DraftText {
  const [draft, setDraft] = useState<string | null>(null);

  return {
    value: draft ?? saved,
    edit: setDraft,
    commit: () => {
      if (draft !== null && draft !== saved) save(draft);
      setDraft(null);
    },
  };
}
