import { describeFallback, type MicrophoneInventory } from "./microphoneModel.ts";
import type { VoiceSnapshot } from "./voiceSnapshot.ts";

type Announced = Pick<VoiceSnapshot, "phase" | "fallback" | "notice" | "outcome">;

export const preparingText = (inventory: Pick<MicrophoneInventory, "access">): string =>
  inventory.access === "prompt" ? "Allow microphone…" : "Starting microphone…";

export function voiceAnnouncement(
  { phase, fallback, notice, outcome }: Announced,
  inventory: MicrophoneInventory,
): string {
  switch (phase.kind) {
    case "preparing":
      return preparingText(inventory);
    case "recording": {
      if (phase.switching) return "Switching microphone";
      if (fallback !== null) {
        const { title, detail } = describeFallback(fallback, inventory.defaultLabel);
        return `${title}. ${detail}`;
      }
      const microphone = phase.microphone ?? inventory.defaultLabel;
      return microphone === null ? "Listening" : `Listening on ${microphone}`;
    }
    case "transcribing":
      return "Transcribing";
    case "error":
      return [phase.problem.title, phase.problem.detail].filter((part) => part !== null).join(". ");
    case "idle":
      if (notice !== null) return notice.message;
      if (outcome === "canceled") return "Dictation canceled";
      return outcome === "inserted" ? "Dictation inserted" : "";
  }
}
