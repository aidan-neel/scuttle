import { lazy } from "react";
import { LazyMount } from "@/components/ui/LazyMount.tsx";
import { useVoice } from "@/speech/VoiceContext.tsx";

const LazyVoiceQuickSetupDialog = lazy(() =>
  import("./VoiceQuickSetupDialog.tsx").then((m) => ({ default: m.VoiceQuickSetupDialog })),
);

export function VoiceQuickSetup() {
  const voice = useVoice();

  return (
    <LazyMount when={voice?.snapshot.setupOpen === true}>
      <LazyVoiceQuickSetupDialog />
    </LazyMount>
  );
}
