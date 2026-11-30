export type VoiceCue = "start" | "stop" | "inserted" | "cancel" | "error";

let sharedAudioContext: AudioContext | null = null;

export const getSharedAudioContext = (): AudioContext | null => {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { readonly webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    sharedAudioContext ??= new Ctor();
    if (sharedAudioContext.state === "suspended") {
      void sharedAudioContext.resume().catch(() => undefined);
    }
    return sharedAudioContext;
  } catch {
    return null;
  }
};

export type Tone = readonly [frequency: number, offset: number, duration: number];

export interface ToneContext {
  readonly currentTime: number;
  readonly destination: AudioNode;
  readonly createOscillator: () => OscillatorNode;
  readonly createGain: () => GainNode;
}

export const playTones = (
  ctx: ToneContext | null,
  notes: ReadonlyArray<Tone>,
  options: { readonly type?: OscillatorType; readonly peak?: number } = {},
): boolean => {
  if (!ctx) return false;
  try {
    const now = ctx.currentTime;
    for (const [freq, offset, duration] of notes) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = options.type ?? "sine";
      osc.frequency.setValueAtTime(freq, now + offset);
      gain.gain.setValueAtTime(0.0001, now + offset);
      gain.gain.exponentialRampToValueAtTime(options.peak ?? 0.07, now + offset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + offset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + offset);
      osc.stop(now + offset + duration + 0.02);
    }
    return true;
  } catch {
    return false;
  }
};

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
