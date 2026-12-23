import { useMicrophoneInventory } from "@/speech/microphones.ts";
import { preparingText } from "@/speech/voiceAnnouncement.ts";
import type { ActiveVoicePhase } from "@/speech/voiceModel.ts";

export interface VoicePhaseText {
  readonly status: string;
  /** The microphone in use, once one is known. */
  readonly microphone: string | null;
}

export function useVoicePhaseText(phase: ActiveVoicePhase): VoicePhaseText {
  const inventory = useMicrophoneInventory();
  if (phase.kind === "preparing") return { status: preparingText(inventory), microphone: null };
  if (phase.kind === "transcribing") return { status: "Transcribing…", microphone: null };
  if (phase.switching) return { status: "Switching microphone…", microphone: null };
  return { status: "Listening…", microphone: phase.microphone ?? inventory.defaultLabel };
}
