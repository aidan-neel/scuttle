import type { SpeechSettings } from "@scuttle/contracts";
import { toDesktopAccelerator } from "@scuttle/shared/speech";
import { useEffect } from "react";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import type { VoiceController } from "./voiceController.ts";
import { createVoiceShortcuts } from "./voiceShortcuts.ts";

const BRIDGE_SETTLE_MS = 60;

export function useVoiceShortcuts(controller: VoiceController, isMac: boolean) {
  useEffect(() => {
    const { onKeyDown, onKeyUp, onBlur, onHotkey } = createVoiceShortcuts(controller, isMac);
    const bridgeOff = getDesktopBridge()?.onVoiceHotkey?.((event) => {
      setTimeout(() => onHotkey(event.focused), BRIDGE_SETTLE_MS);
    });

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", onBlur);
      bridgeOff?.();
    };
  }, [controller, isMac]);
}

export function useDesktopVoiceShortcut(
  controller: VoiceController,
  settings: Pick<SpeechSettings, "shortcutChord" | "globalHotkeyEnabled">,
  loaded: boolean,
) {
  const { shortcutChord: chord, globalHotkeyEnabled: enabled } = settings;

  useEffect(() => {
    const bridge = getDesktopBridge();
    if (bridge?.setVoiceGlobalShortcut === undefined) {
      controller.setGlobalShortcut({ kind: "unsupported" });
      return;
    }
    if (!loaded) return;
    const accelerator = toDesktopAccelerator(chord);
    let cancelled = false;
    void bridge
      .setVoiceGlobalShortcut({ enabled: enabled && accelerator !== null, accelerator })
      .then((result) => {
        if (cancelled) return;
        if (!enabled) controller.setGlobalShortcut({ kind: "off" });
        else if (result.registered) {
          controller.setGlobalShortcut({
            kind: "registered",
            accelerator: result.accelerator ?? accelerator ?? chord,
          });
        } else controller.setGlobalShortcut({ kind: "failed", accelerator });
      })
      .catch(() => {
        if (!cancelled) controller.setGlobalShortcut({ kind: "failed", accelerator });
      });
    return () => {
      cancelled = true;
    };
  }, [controller, chord, enabled, loaded]);
}
