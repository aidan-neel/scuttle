import { useEffect, useEffectEvent } from "react";
import {
  type GlobalShortcutAction,
  isBareSlash,
  isEditableElement,
  isHistoryBackspace,
  mayBeGlobalShortcut,
  resolveGlobalShortcut,
} from "@/lib/globalShortcuts.ts";
import { IS_MAC } from "@/speech/VoiceContext.tsx";

export type ShellShortcut = Exclude<GlobalShortcutAction, { readonly kind: "focus-composer" }>;

/**
 * Runs the app-wide keyboard shortcuts from one window listener bound for the shell's lifetime.
 * Plain typing leaves before any document lookup, so a keystroke in the composer stays cheap.
 */
export function useGlobalShortcuts(isDesktop: boolean, run: (action: ShellShortcut) => void) {
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (isHistoryBackspace(event)) {
      event.preventDefault();
      return;
    }

    if (!mayBeGlobalShortcut(event)) return;

    const action = resolveGlobalShortcut(event, {
      isMac: IS_MAC,
      isDesktop,
      isEditableTarget: isEditableElement(event.target),
      hasOpenDialog: isBareSlash(event) && document.querySelector('[role="dialog"]') !== null,
    });
    if (action === null) return;

    if (action.kind === "focus-composer") {
      const composer = document.querySelector<HTMLElement>("[data-composer-input]");
      if (composer === null) return;
      event.preventDefault();
      composer.focus();
      return;
    }

    event.preventDefault();
    run(action);
  });

  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);
}
