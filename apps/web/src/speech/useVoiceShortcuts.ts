import type { SpeechSettings } from "@scuttle/contracts";
import { matchesKeyChord, toDesktopAccelerator } from "@scuttle/shared/speech";
import { useEffect } from "react";
import { getDesktopBridge } from "@/lib/desktopBridge.ts";
import type { VoiceController } from "./voiceController.ts";
import {
  isActivePhase,
  isChordRelease,
  type ShortcutDecision,
  type ShortcutPress,
  shortcutDownDecision,
  shortcutUpDecision,
  shouldHandleBridgeTrigger,
} from "./voiceModel.ts";

const BRIDGE_SETTLE_MS = 60;

export function useVoiceShortcuts(
  controller: VoiceController,
  settings: Pick<SpeechSettings, "shortcutChord" | "shortcutMode">,
  isMac: boolean,
) {
  const { shortcutChord: chord, shortcutMode: mode } = settings;

  useEffect(() => {
    let press: ShortcutPress | null = null;
    let lastKeyTriggerAt: number | null = null;

    const run = (decision: ShortcutDecision) => {
      if (decision === "start") void controller.start(controller.originNow());
      else if (decision === "stop") void controller.stop();
    };

    const release = () => {
      if (press === null) return;
      const decision = shortcutUpDecision(mode, press, performance.now());
      press = null;
      run(decision);
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.target instanceof Element && event.target.closest("[data-shortcut-recorder]")) {
        return;
      }
      const phase = controller.getSnapshot().phase;
      const inMenu = event.target instanceof Element && event.target.closest('[role="menu"]');
      if (event.key === "Escape" && isActivePhase(phase) && !inMenu) {
        event.preventDefault();
        event.stopPropagation();
        controller.cancel();
        return;
      }
      if (event.isComposing || !matchesKeyChord(event, chord, isMac)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;
      lastKeyTriggerAt = performance.now();
      const active = phase.kind === "preparing" || phase.kind === "recording";
      const decision = shortcutDownDecision(mode, active);
      press = { pressedAt: lastKeyTriggerAt, started: decision === "start" };
      run(decision);
    };

    const onKeyUp = (event: KeyboardEvent) => {
      if (press !== null && isChordRelease(event, chord, isMac)) release();
    };

    const bridgeOff = getDesktopBridge()?.onVoiceHotkey?.((event) => {
      setTimeout(() => {
        if (
          !shouldHandleBridgeTrigger({
            focused: event.focused,
            now: performance.now(),
            lastKeyTriggerAt,
          })
        ) {
          return;
        }
        void controller.toggle(controller.originNow());
      }, BRIDGE_SETTLE_MS);
    });

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("keyup", onKeyUp, true);
    window.addEventListener("blur", release);
    return () => {
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("keyup", onKeyUp, true);
      window.removeEventListener("blur", release);
      bridgeOff?.();
    };
  }, [controller, chord, mode, isMac]);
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
