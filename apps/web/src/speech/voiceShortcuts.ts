import { matchesKeyChord } from "@scuttle/shared/speech";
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

const OPEN_OVERLAY =
  '[role="menu"], [role="listbox"], [role="dialog"], [data-composer-input][aria-expanded="true"]';

interface HeldPress extends ShortcutPress {
  readonly chord: string;
}

/** An open menu, palette or dialog closes first, unless it is what holds the dictating composer. */
const escapeBelongsToOverlay = (target: EventTarget | null): boolean => {
  const overlay = target instanceof Element ? target.closest(OPEN_OVERLAY) : null;
  if (overlay === null) return false;
  return overlay.getAttribute("role") !== "dialog" || !overlay.querySelector("[data-voice-bar]");
};

const isRecordingShortcut = (target: EventTarget | null): boolean =>
  target instanceof Element && target.closest("[data-shortcut-recorder]") !== null;

/**
 * Reads the chord and mode when a key moves rather than when it is set up, so settings that load
 * while the keys are held cannot drop the press and leave the microphone on.
 */
export function createVoiceShortcuts(controller: VoiceController, isMac: boolean) {
  let press: HeldPress | null = null;
  let lastKeyTriggerAt: number | null = null;

  const run = (decision: ShortcutDecision) => {
    if (decision === "start") void controller.start(controller.originNow());
    else if (decision === "stop") void controller.stop();
  };

  const release = () => {
    const { shortcutMode } = controller.getSnapshot().settings;
    const decision = shortcutUpDecision(shortcutMode, press, performance.now());
    press = null;
    run(decision);
  };

  const cancelOnEscape = (event: KeyboardEvent) => {
    if (escapeBelongsToOverlay(event.target)) return;
    event.preventDefault();
    event.stopPropagation();
    press = null;
    controller.cancel();
  };

  return {
    onKeyDown: (event: KeyboardEvent) => {
      if (event.isComposing || isRecordingShortcut(event.target)) return;
      const { phase, settings } = controller.getSnapshot();
      if (event.key === "Escape" && isActivePhase(phase)) {
        cancelOnEscape(event);
        return;
      }

      const chord = settings.shortcutChord;
      if (!matchesKeyChord(event, chord, isMac)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.repeat) return;

      lastKeyTriggerAt = performance.now();
      const active = phase.kind === "preparing" || phase.kind === "recording";
      const decision = shortcutDownDecision(settings.shortcutMode, active);
      press = { chord, pressedAt: lastKeyTriggerAt, started: decision === "start" };
      run(decision);
    },
    onKeyUp: (event: KeyboardEvent) => {
      if (press !== null && isChordRelease(event, press.chord, isMac)) release();
    },
    onBlur: () => {
      // A permission prompt takes focus while the microphone opens. The release will never be
      // seen, so dictation carries on hands-free.
      if (controller.getSnapshot().phase.kind === "preparing") press = null;
      else release();
    },
    onHotkey: (focused: boolean) => {
      const now = performance.now();
      if (!shouldHandleBridgeTrigger({ focused, now, lastKeyTriggerAt })) return;
      void controller.toggle(controller.originNow());
    },
  };
}
