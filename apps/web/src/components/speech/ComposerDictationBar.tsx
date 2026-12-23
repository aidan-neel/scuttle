import { useEffectEvent, useLayoutEffect, useRef } from "react";
import { COMPOSER_ICON_CONTROL } from "@/components/ui/composerControl.ts";
import type { ComposerVoice } from "@/speech/useComposerVoice.ts";
import type { VoiceController } from "@/speech/voiceController.ts";
import { useVoicePreview } from "@/speech/voiceLiveStore.ts";
import { type ActiveVoicePhase, isActivePhase } from "@/speech/voiceModel.ts";
import { pressIntoEditor } from "./pressIntoEditor.ts";
import { useVoicePhaseText } from "./useVoicePhaseText.ts";
import { CancelVoiceButton, FinishVoiceButton } from "./VoiceActions.tsx";
import { VoiceMeter } from "./VoiceMeter.tsx";

/** The room a draft beside the controls leaves for the meter. */
export const DICTATION_METER_ROOM = "pr-[7.25rem] @max-sm/composer:pr-10";

// The microphone button hides as the bar opens, so whoever pressed it lands on Finish, where Enter
// inserts. Someone already in the draft keeps typing there.
const dictationStartedOutsideDraft = (bar: HTMLElement): boolean => {
  const active = document.activeElement;
  if (active === null || active === document.body) return true;
  if (active.closest("[data-composer-input]") !== null) return false;
  return bar.closest("[data-composer]")?.contains(active) === true;
};

function DictationStatus({
  controller,
  phase,
  hasDraft,
}: {
  readonly controller: VoiceController;
  readonly phase: ActiveVoicePhase;
  readonly hasDraft: boolean;
}) {
  const { status, microphone } = useVoicePhaseText(phase);
  const draftTaken = useVoicePreview(controller.live) !== "" || hasDraft;

  if (phase.kind === "recording" && !phase.switching) {
    return (
      <VoiceMeter
        live={controller.live}
        title={microphone ?? undefined}
        waveformClassName="@max-sm/composer:hidden"
      />
    );
  }
  if (!draftTaken) return null;
  return (
    <span className="min-w-0 truncate text-label text-fg-muted @max-sm/composer:sr-only">
      {status}
    </span>
  );
}

function ActiveDictationBar({
  controller,
  phase,
  hasDraft,
  focusEditor,
}: {
  readonly controller: VoiceController;
  readonly phase: ActiveVoicePhase;
  readonly hasDraft: boolean;
  readonly focusEditor: () => void;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const finishRef = useRef<HTMLButtonElement>(null);
  const returnFocus = useEffectEvent(focusEditor);

  useLayoutEffect(() => {
    const bar = barRef.current;
    if (bar === null) return;
    if (dictationStartedOutsideDraft(bar)) finishRef.current?.focus({ preventScroll: true });
    return () => {
      if (!bar.contains(document.activeElement)) return;
      // Strict Mode replays this cleanup with the bar still open, so wait to see it leave.
      queueMicrotask(() => {
        if (!bar.isConnected) returnFocus();
      });
    };
  }, []);

  return (
    <div
      ref={barRef}
      role="group"
      aria-label="Dictation"
      data-voice-bar=""
      className="pointer-events-none absolute inset-0 flex items-center gap-1 pointer-coarse:gap-4 [&_button]:pointer-events-auto"
    >
      <CancelVoiceButton controller={controller} />
      <div className="flex min-w-0 flex-1 items-center justify-end pr-1.5">
        <div
          className="pointer-events-auto flex min-w-0"
          onMouseDown={(event) => pressIntoEditor(event, focusEditor)}
        >
          <DictationStatus controller={controller} phase={phase} hasDraft={hasDraft} />
        </div>
      </div>
      <FinishVoiceButton
        ref={finishRef}
        controller={controller}
        listening={phase.kind === "recording" && !phase.switching}
      />
      <span aria-hidden className={COMPOSER_ICON_CONTROL} />
    </div>
  );
}

/**
 * Dictation over the composer's own controls: Cancel where the add button sits, Finish where the
 * microphone does, and Send left where it was.
 */
export function ComposerDictationBar({
  composerVoice: { voice, mine, focusEditor },
  hasDraft,
}: {
  readonly composerVoice: ComposerVoice;
  readonly hasDraft: boolean;
}) {
  if (voice === null || !mine || !isActivePhase(voice.snapshot.phase)) return null;

  return (
    <ActiveDictationBar
      controller={voice.controller}
      phase={voice.snapshot.phase}
      hasDraft={hasDraft}
      focusEditor={focusEditor}
    />
  );
}
