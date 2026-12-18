import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { describeFallback } from "@/speech/microphoneModel.ts";
import { useMicrophoneInventory } from "@/speech/microphones.ts";
import type { ComposerVoice } from "@/speech/useComposerVoice.ts";
import { VoiceNotice, VoiceProblemNotice } from "./VoiceNotice.tsx";
import { useVoiceNoticeSlot } from "./VoiceNoticeStack.tsx";

function NoticeFrame({ children }: { readonly children: ReactNode }) {
  const slot = useVoiceNoticeSlot();
  if (slot.kind === "floating") {
    return (
      <div className="absolute right-0 bottom-full z-30 mb-2 w-[min(26rem,100%)] rounded-card bg-menu px-3 py-2.5 shadow-menu transition-[opacity,translate] duration-150 ease-out-quint starting:translate-y-1 starting:opacity-0">
        {children}
      </div>
    );
  }
  if (slot.element === null) return null;
  return createPortal(
    <div className="mb-2 rounded-control border border-edge bg-panel px-3 py-2 transition-opacity duration-150 ease-out-quint starting:opacity-0">
      {children}
    </div>,
    slot.element,
  );
}

export function ComposerVoiceNotice({ composerVoice }: { readonly composerVoice: ComposerVoice }) {
  const { voice, mine, dictating, focusEditor } = composerVoice;
  const { defaultLabel } = useMicrophoneInventory(mine);
  if (voice === null || !mine) return null;
  const { controller, snapshot } = voice;
  if (snapshot.phase.kind === "error") {
    return (
      <NoticeFrame>
        <VoiceProblemNotice
          controller={controller}
          problem={snapshot.phase.problem}
          onFocusLeft={focusEditor}
        />
      </NoticeFrame>
    );
  }
  if (snapshot.fallback === null || !dictating) return null;
  return (
    <NoticeFrame>
      <VoiceNotice
        tone="neutral"
        {...describeFallback(snapshot.fallback, defaultLabel)}
        onDismiss={controller.dismissFallback}
        onFocusLeft={focusEditor}
      />
    </NoticeFrame>
  );
}
