import type { ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";
import { describeFallback } from "@/speech/microphoneModel.ts";
import { useMicrophoneInventory } from "@/speech/microphones.ts";
import type { ComposerVoice } from "@/speech/useComposerVoice.ts";
import { VoiceNotice, VoiceProblemNotice } from "./VoiceNotice.tsx";
import { useVoiceNoticeSlot } from "./VoiceNoticeStack.tsx";

const ROW =
  "mb-2 rounded-card bg-composer shadow-raised py-2.5 pr-[0.6875rem] pl-3.5 transition-opacity duration-150 ease-out-quint starting:opacity-0";

function NoticeFrame({ children }: { readonly children: ReactNode }) {
  const slot = useVoiceNoticeSlot();
  if (slot.kind === "floating") {
    return <div className={cn(ROW, "absolute inset-x-0 bottom-full z-30")}>{children}</div>;
  }
  if (slot.element === null) return null;
  return createPortal(<div className={ROW}>{children}</div>, slot.element);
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
