import type { CaptainFacet, UpdateCaptainRequest } from "@scuttle/contracts";
import { useEffect, useState } from "react";
import { type CaptainDraft, draftOf, reviewDraft } from "./captainDraft.ts";

const SAVED_HOLD_MS = 650;

export type SavePhase = "idle" | "saving" | "saved" | "failed";

export interface CaptainDraftState {
  readonly draft: CaptainDraft;
  readonly invalid: ReadonlySet<keyof CaptainDraft>;
  readonly dirty: boolean;
  readonly canSave: boolean;
  readonly phase: SavePhase;
  readonly edit: (changes: Partial<CaptainDraft>) => void;
  readonly save: () => Promise<void>;
}

/** Holds unsaved settings until Save. They start over each time the dialog opens. */
export function useCaptainDraft({
  open,
  captain,
  onUpdate,
  onSaved,
}: {
  readonly open: boolean;
  readonly captain: CaptainFacet;
  readonly onUpdate: (patch: UpdateCaptainRequest) => Promise<unknown>;
  readonly onSaved: () => void;
}): CaptainDraftState {
  const [wasOpen, setWasOpen] = useState(open);
  const [changes, setChanges] = useState<Partial<CaptainDraft>>({});
  const [phase, setPhase] = useState<SavePhase>("idle");

  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) {
      setChanges({});
      setPhase("idle");
    }
  }

  useEffect(() => {
    if (phase !== "saved" || !open) return;
    const timer = setTimeout(onSaved, SAVED_HOLD_MS);
    return () => clearTimeout(timer);
  }, [phase, open]);

  const draft = { ...draftOf(captain), ...changes };
  const { changed, invalid, patch } = reviewDraft(draft, captain);
  const settled = phase === "idle" || phase === "failed";
  const canSave = settled && changed && invalid.size === 0;

  return {
    draft,
    invalid,
    dirty: changed && phase !== "saved",
    canSave,
    phase,
    edit: (next) => {
      if (!settled) return;
      setChanges((current) => ({ ...current, ...next }));
      setPhase("idle");
    },
    save: async () => {
      if (!canSave) return;
      setPhase("saving");
      try {
        await onUpdate(patch);
        setPhase("saved");
      } catch {
        setPhase("failed");
      }
    },
  };
}
