import type { ComposerHandle } from "@/components/home/ComposerSurface.tsx";
import { mergeSavedDrafts } from "@/components/home/ComposerDraftPlugin.tsx";
import {
  EMPTY_DRAFT,
  readComposerDraft,
  saveComposerDraft,
  type SavedDraft,
} from "@/components/home/composerDrafts.ts";

export const HOME_DRAFT_KEY = "home";

let homeComposer: ComposerHandle | null = null;

export const registerHomeComposer = (handle: ComposerHandle): (() => void) => {
  homeComposer = handle;
  return () => {
    if (homeComposer === handle) homeComposer = null;
  };
};

export const deliverHomeComposerDraft = (draft: SavedDraft, navigateToHome: () => void): void => {
  const handle = homeComposer;
  if (handle !== null) {
    handle.appendDraft(draft);
    handle.focus();
    return;
  }
  const existing = readComposerDraft(HOME_DRAFT_KEY) ?? EMPTY_DRAFT;
  saveComposerDraft(HOME_DRAFT_KEY, mergeSavedDrafts(existing, draft));
  navigateToHome();
};
