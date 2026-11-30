import type { ReactNode } from "react";
import { describeFallback } from "@/speech/microphoneModel.ts";
import { useMicrophoneInventory } from "@/speech/microphones.ts";
import type { ComposerVoice } from "@/speech/useComposerVoice.ts";
import { VoiceNotice, VoiceProblemNotice } from "./VoiceNotice.tsx";

function FloatingNotice({ children }: { readonly children: ReactNode }) {
  return (
    <div className="absolute right-0 bottom-full z-30 mb-2 w-[min(26rem,100%)] rounded-card bg-menu px-3 py-2.5 shadow-menu transition-[opacity,translate] duration-150 ease-out-quint starting:translate-y-1 starting:opacity-0">
      {children}
    </div>
  );
}

export function ComposerVoiceNotice({ composerVoice }: { readonly composerVoice: ComposerVoice }) {
  const { voice, mine, dictating, focusEditor } = composerVoice;
  const { defaultLabel } = useMicrophoneInventory();
  if (voice === null || !mine) return null;
  const { controller, snapshot } = voice;
  if (snapshot.phase.kind === "error") {
    return (
      <FloatingNotice>
        <VoiceProblemNotice
          controller={controller}
          problem={snapshot.phase.problem}
          onFocusLeft={focusEditor}
        />
      </FloatingNotice>
    );
  }
  if (snapshot.fallback === null || !dictating) return null;
  return (
    <FloatingNotice>
      <VoiceNotice
        tone="neutral"
        {...describeFallback(snapshot.fallback, defaultLabel)}
        onDismiss={controller.dismissFallback}
        onFocusLeft={focusEditor}
      />
    </FloatingNotice>
  );
}
