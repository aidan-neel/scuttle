import { type MouseEvent, type ReactNode, useLayoutEffect, useRef } from "react";
import { EDITOR_ROOM, type EditorRoom } from "@/components/home/ComposerEditorField.tsx";
import { cn } from "@/lib/utils";
import type { ComposerVoice } from "@/speech/useComposerVoice.ts";
import type { VoiceController } from "@/speech/voiceController.ts";
import { useVoicePreview } from "@/speech/voiceLiveStore.ts";
import { type ActiveVoicePhase, isActivePhase } from "@/speech/voiceModel.ts";
import { pressIntoEditor } from "./pressIntoEditor.ts";
import { useVoicePhaseText } from "./useVoicePhaseText.ts";

function DictatedWords({
  controller,
  phase,
  room,
  hasDraft,
  focusEditor,
}: {
  readonly controller: VoiceController;
  readonly phase: ActiveVoicePhase;
  readonly room: EditorRoom;
  readonly hasDraft: boolean;
  readonly focusEditor: () => void;
}) {
  const focusDraft = (event: MouseEvent) => pressIntoEditor(event, focusEditor);
  const words = useVoicePreview(controller.live);
  const { status } = useVoicePhaseText(phase);
  const scrollRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    if (scroller !== null) scroller.scrollTop = scroller.scrollHeight;
  }, [words]);

  if (words === "" && hasDraft) return null;
  if (words === "") {
    return (
      <div
        onMouseDown={focusDraft}
        className={cn(EDITOR_ROOM[room], "col-start-1 row-start-1 text-fg-muted")}
      >
        {status}
      </div>
    );
  }
  return (
    <div
      ref={scrollRef}
      data-voice-preview=""
      onMouseDown={focusDraft}
      className={cn(
        "scrollbar-none overflow-y-auto wrap-anywhere whitespace-pre-wrap transition-colors duration-150",
        phase.kind === "transcribing" ? "text-fg-muted" : "text-fg",
        EDITOR_ROOM[room],
        hasDraft ? "min-h-0 max-h-[6.875rem] pt-0" : "col-start-1 row-start-1 max-h-[12.5rem]",
      )}
    >
      {words}
    </div>
  );
}

/** The draft, with what dictation hears shown in the place and type it will be inserted in. */
export function ComposerDictationDraft({
  composerVoice: { voice, dictating, focusEditor },
  room,
  hasDraft,
  children,
}: {
  readonly composerVoice: ComposerVoice;
  readonly room: EditorRoom;
  readonly hasDraft: boolean;
  readonly children: ReactNode;
}) {
  const phase = dictating && voice !== null ? voice.snapshot.phase : null;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)]">
      {/* Opacity rather than visibility: a hidden editor would lose focus and its shortcuts. */}
      <div className={cn("col-start-1 row-start-1", dictating && !hasDraft && "opacity-0")}>
        {children}
      </div>
      {voice !== null && phase !== null && isActivePhase(phase) && (
        <DictatedWords
          controller={voice.controller}
          phase={phase}
          room={room}
          hasDraft={hasDraft}
          focusEditor={focusEditor}
        />
      )}
    </div>
  );
}
