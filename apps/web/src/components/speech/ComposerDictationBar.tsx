import { type ReactNode, useEffectEvent, useLayoutEffect, useRef } from "react";
import { Button } from "@/components/ui/Button.tsx";
import { COMPOSER_CONTROL } from "@/components/ui/composerControl.ts";
import { DotSpinner } from "@/components/ui/DotSpinner.tsx";
import { Shimmer } from "@/components/ui/Shimmer.tsx";
import { cn } from "@/lib/utils";
import type { ComposerVoice } from "@/speech/useComposerVoice.ts";
import type { VoiceController } from "@/speech/voiceController.ts";
import { useVoiceLive } from "@/speech/voiceLiveStore.ts";
import { type ActiveVoicePhase, formatElapsed, isActivePhase } from "@/speech/voiceModel.ts";
import { useVoicePhaseText } from "./useVoicePhaseText.ts";
import { VoiceLevelBars } from "./VoiceLevelBars.tsx";

const WAVEFORM_BARS = 47;

// The microphone button hides as the bar opens, so whoever pressed it lands on Done, where Enter
// inserts. Someone already in the draft keeps typing there.
const dictationStartedOutsideDraft = (bar: HTMLElement): boolean => {
  const active = document.activeElement;
  if (active === null || active === document.body) return true;
  if (active.closest("[data-composer-input]") !== null) return false;
  return bar.closest("[data-composer]")?.contains(active) === true;
};

const keepFocus = (event: { preventDefault: () => void }) => event.preventDefault();

const STATUS = "flex flex-1 items-center gap-2 text-label whitespace-nowrap text-fg-secondary";

/** Stands where the add button does, so the words beside it start where the draft does. */
function StatusGlyph({ children }: { readonly children: ReactNode }) {
  return (
    <span className="flex size-[1.875rem] shrink-0 items-center justify-center">{children}</span>
  );
}

function DictationStatus({
  controller,
  phase,
}: {
  readonly controller: VoiceController;
  readonly phase: ActiveVoicePhase;
}) {
  const { elapsedMs } = useVoiceLive(controller.live);
  const { status, microphone } = useVoicePhaseText(phase);

  if (phase.kind !== "recording" || phase.switching) {
    return (
      <span className={STATUS}>
        <StatusGlyph>
          <DotSpinner variant="loading" label="" className="size-3.5 text-fg-muted" />
        </StatusGlyph>
        <Shimmer active={phase.kind === "transcribing"}>{status}</Shimmer>
      </span>
    );
  }

  return (
    <span title={microphone ?? undefined} className={STATUS}>
      <StatusGlyph>
        <span aria-hidden className="size-1.5 rounded-full bg-danger motion-safe:animate-pulse" />
      </StatusGlyph>
      <span className="@max-sm/composer:sr-only">{status}</span>
      <span className="text-fg-muted tabular-nums">{formatElapsed(elapsedMs)}</span>
    </span>
  );
}

function TranscriptPreview({ text }: { readonly text: string }) {
  const scrollRef = useRef<HTMLParagraphElement>(null);

  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (scroller !== null) scroller.scrollTop = scroller.scrollHeight;
  }, [text]);

  return (
    <p
      ref={scrollRef}
      data-voice-preview=""
      className="scrollbar-none max-h-[6.1875rem] overflow-y-auto pt-[0.6875rem] pr-4 pl-[2.8125rem] text-prompt text-pretty wrap-anywhere text-fg"
    >
      {text}
    </p>
  );
}

function ActiveDictationBar({
  controller,
  phase,
  focusEditor,
  className,
}: {
  readonly controller: VoiceController;
  readonly phase: ActiveVoicePhase;
  readonly focusEditor: () => void;
  readonly className: string | undefined;
}) {
  const live = useVoiceLive(controller.live);
  const barRef = useRef<HTMLDivElement>(null);
  const finishRef = useRef<HTMLButtonElement>(null);
  const listening = phase.kind === "recording" && !phase.switching;
  const transcribing = phase.kind === "transcribing";
  const returnFocus = useEffectEvent(focusEditor);

  useLayoutEffect(() => {
    const bar = barRef.current;
    if (bar === null) return;
    if (dictationStartedOutsideDraft(bar)) finishRef.current?.focus({ preventScroll: true });
    return () => {
      if (bar.contains(document.activeElement)) returnFocus();
    };
  }, []);

  // Done goes away once transcription starts and drops focus to the page if it held it.
  useLayoutEffect(() => {
    if (transcribing && document.activeElement === document.body) returnFocus();
  }, [transcribing]);

  return (
    <div
      ref={barRef}
      role="group"
      aria-label="Dictation"
      data-voice-bar=""
      className={cn(
        "flex min-w-0 flex-col justify-end transition-opacity duration-150 ease-out starting:opacity-0",
        className,
      )}
    >
      {live.preview !== "" && <TranscriptPreview text={live.preview} />}

      <div className="flex h-11 min-w-0 items-center gap-4 px-[0.4375rem]">
        <DictationStatus controller={controller} phase={phase} />

        {listening && (
          <VoiceLevelBars
            levels={live.levels}
            bars={WAVEFORM_BARS}
            className="h-5 min-w-0 justify-center gap-[3px] overflow-hidden text-fg-secondary"
          />
        )}

        <div className="flex flex-1 items-center justify-end gap-1">
          <Button
            type="button"
            tabIndex={0}
            variant="ghost"
            aria-label="Cancel dictation"
            tooltip="Cancel · Esc"
            onMouseDown={keepFocus}
            onClick={() => controller.cancel()}
            className={cn(COMPOSER_CONTROL, "px-2.5")}
          >
            Cancel
          </Button>
          {!transcribing && (
            <Button
              ref={finishRef}
              type="button"
              tabIndex={0}
              variant="primary"
              aria-label="Finish dictation"
              tooltip="Insert the text"
              disabled={phase.kind === "preparing"}
              focusableWhenDisabled
              onMouseDown={keepFocus}
              onClick={() => void controller.stop()}
              className={cn(COMPOSER_CONTROL, "px-3")}
            >
              Done
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Dictation inside the composer: what it hears, how long it has listened, and how to end it. */
export function ComposerDictationBar({
  composerVoice: { voice, mine, focusEditor },
  className,
}: {
  readonly composerVoice: ComposerVoice;
  readonly className?: string | undefined;
}) {
  if (voice === null || !mine || !isActivePhase(voice.snapshot.phase)) return null;

  return (
    <ActiveDictationBar
      controller={voice.controller}
      phase={voice.snapshot.phase}
      focusEditor={focusEditor}
      className={className}
    />
  );
}
