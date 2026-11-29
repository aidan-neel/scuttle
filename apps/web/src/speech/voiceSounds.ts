import {
  getSharedAudioContext,
  playTones,
  type Tone,
  type ToneContext,
} from "@/lib/turnNotifications.ts";

export type VoiceCue = "start" | "stop" | "inserted" | "cancel" | "error";

const CUES: Readonly<
  Record<VoiceCue, { readonly tones: ReadonlyArray<Tone>; readonly type: OscillatorType }>
> = {
  start: {
    type: "sine",
    tones: [
      [523.25, 0, 0.08],
      [783.99, 0.06, 0.11],
    ],
  },
  stop: {
    type: "sine",
    tones: [
      [783.99, 0, 0.08],
      [523.25, 0.06, 0.11],
    ],
  },
  inserted: {
    type: "sine",
    tones: [
      [1046.5, 0, 0.07],
      [1318.51, 0.05, 0.1],
    ],
  },
  cancel: {
    type: "triangle",
    tones: [
      [392.0, 0, 0.08],
      [293.66, 0.07, 0.12],
    ],
  },
  error: {
    type: "triangle",
    tones: [
      [233.08, 0, 0.1],
      [233.08, 0.15, 0.12],
    ],
  },
};

export const playVoiceCue = (
  cue: VoiceCue,
  context: ToneContext | null = getSharedAudioContext(),
): boolean => playTones(context, CUES[cue].tones, { type: CUES[cue].type, peak: 0.06 });

export const primeVoiceAudio = (): void => {
  getSharedAudioContext();
};
