import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { retryableLazy } from "@/lib/retryableLazy.ts";
import { useVoice } from "@/speech/VoiceContext.tsx";

const LazyVoiceQuickSetupDialog = retryableLazy(() =>
  import("./VoiceQuickSetupDialog.tsx").then((m) => m.VoiceQuickSetupDialog),
);

export function VoiceQuickSetup() {
  const voice = useVoice();

  return (
    <LazyMount
      when={voice?.snapshot.setupOpen === true}
      onDismiss={() => voice?.controller.setSetupOpen(false)}
    >
      <LazyVoiceQuickSetupDialog />
    </LazyMount>
  );
}
