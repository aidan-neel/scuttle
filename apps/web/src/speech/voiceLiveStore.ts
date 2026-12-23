import { useSyncExternalStore } from "react";
import { EMPTY_LIVE, type VoiceLive } from "./voiceModel.ts";

export interface VoiceLiveStore {
  readonly get: () => VoiceLive;
  readonly set: (next: VoiceLive) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

export function createVoiceLiveStore(): VoiceLiveStore {
  let live = EMPTY_LIVE;
  const listeners = new Set<() => void>();
  return {
    get: () => live,
    set: (next) => {
      live = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export const useVoiceLive = (store: VoiceLiveStore): VoiceLive =>
  useSyncExternalStore(store.subscribe, store.get, store.get);

/** Only the words, for text that would otherwise render again with every meter level. */
export const useVoicePreview = (store: VoiceLiveStore): string =>
  useSyncExternalStore(
    store.subscribe,
    () => store.get().preview,
    () => store.get().preview,
  );
