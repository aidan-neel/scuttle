import {
  openSpeechStream,
  type ScuttleSpeechApi,
  type SpeechStreamHandle,
} from "@scuttle/client-runtime";
import {
  SPEECH_SAMPLE_RATE,
  SPEECH_STREAM_MAX_QUEUED_BYTES,
  type SpeechTranscriptionOptions,
} from "@scuttle/contracts";
import { MAX_DICTATION_MS, type PcmCapture, startPcmCapture } from "./browserPcmCapture.ts";
import { DEFAULT_MICROPHONE_ID } from "./microphoneModel.ts";
import { concatPcm } from "./pcmResampler.ts";
import { getSpeechApi, getSpeechBaseUrl } from "./speechClient.ts";

const MIN_SPEECH_SAMPLES = SPEECH_SAMPLE_RATE / 5;
const TRANSCRIBE_GRACE_MS = 45_000;
const MAX_SPEECH_SAMPLES = SPEECH_STREAM_MAX_QUEUED_BYTES / Float32Array.BYTES_PER_ELEMENT;

export interface VoiceSessionInput {
  readonly options: SpeechTranscriptionOptions;
  readonly microphoneId: string;
  readonly stream: boolean;
  readonly onLevel: (level: number, elapsedMs: number) => void;
  readonly onPreview: (text: string) => void;
  readonly onLimit: () => void;
  readonly onMicrophone: (opened: MicrophoneOpened) => void;
  readonly onMicrophoneGone: () => void;
}

export interface MicrophoneOpened {
  readonly microphoneId: string;
  readonly lost: boolean;
}

export interface VoiceSession {
  readonly switchMicrophone: (microphoneId: string) => Promise<void>;
  readonly finish: () => Promise<string>;
  readonly cancel: () => void;
}

interface VoiceSessionDeps {
  readonly startCapture: typeof startPcmCapture;
  readonly speechApi: () => Promise<Pick<ScuttleSpeechApi, "transcribe">>;
  readonly openStream: (
    options: SpeechTranscriptionOptions,
    onPreview: (text: string) => void,
  ) => Promise<SpeechStreamHandle>;
  readonly transcribeGraceMs: number;
}

const BROWSER_DEPS: VoiceSessionDeps = {
  startCapture: startPcmCapture,
  speechApi: getSpeechApi,
  openStream: async (options, onPreview) =>
    openSpeechStream({
      baseUrl: await getSpeechBaseUrl(),
      options,
      onUpdate: (text) => onPreview(text ? `${text.committed}${text.tentative}`.trim() : ""),
    }),
  transcribeGraceMs: TRANSCRIBE_GRACE_MS,
};

const withTimeout = async <A>(work: Promise<A>, ms: number, message: string): Promise<A> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), ms);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
};

export async function startVoiceSession(
  input: VoiceSessionInput,
  overrides: Partial<VoiceSessionDeps> = {},
): Promise<VoiceSession> {
  const deps = { ...BROWSER_DEPS, ...overrides };
  const chunks: Float32Array<ArrayBuffer>[] = [];
  let stream: SpeechStreamHandle | null = null;
  let streamFailed = false;
  let startedAt: number | null = null;
  const openCapture = (microphoneId: string) => {
    const offsetMs = startedAt === null ? 0 : performance.now() - startedAt;
    return deps.startCapture({
      microphoneId,
      maxDurationMs: MAX_DICTATION_MS - offsetMs,
      onChunk: (pcm) => {
        chunks.push(pcm);
        if (!streamFailed) stream?.sendPcm(pcm);
      },
      onLevel: (level, elapsedMs) => input.onLevel(level, offsetMs + elapsedMs),
      onLimit: input.onLimit,
      onDisconnect: () => void replaceCapture(DEFAULT_MICROPHONE_ID, true),
    });
  };

  let capture: PcmCapture | null = null;
  let ended = false;
  let canceled = false;
  let replacing = Promise.resolve();
  let retiring = Promise.resolve();

  const replaceCapture = (microphoneId: string, lost: boolean): Promise<void> => {
    replacing = replacing.then(async () => {
      if (ended) return;
      const previous = capture;
      capture = null;
      retiring = previous?.stop() ?? Promise.resolve();
      await retiring;
      try {
        const next = await openCapture(microphoneId).catch(() =>
          openCapture(DEFAULT_MICROPHONE_ID),
        );
        if (ended) {
          next.cancel();
          return;
        }
        capture = next;
        input.onMicrophone({ microphoneId: next.microphoneId, lost });
      } catch {
        if (!ended) input.onMicrophoneGone();
      }
    });
    return replacing;
  };

  const transcribeBuffered = async () => {
    const pcm = concatPcm(chunks).subarray(0, MAX_SPEECH_SAMPLES);
    if (pcm.length < MIN_SPEECH_SAMPLES) return "";
    const api = await deps.speechApi();
    const audioMs = (pcm.length / SPEECH_SAMPLE_RATE) * 1_000;
    const { text } = await withTimeout(
      api.transcribe(pcm, input.options),
      audioMs + deps.transcribeGraceMs,
      "The speech engine took too long.",
    );
    return text;
  };

  // Opened only once the microphone is live, so a permission prompt never holds the speech engine.
  const openLiveStream = async () => {
    try {
      const next = await deps.openStream(input.options, input.onPreview);
      if (ended) {
        next.cancel();
        return;
      }
      stream = next;
      for (const chunk of chunks) next.sendPcm(chunk);
      await next.ready;
    } catch {
      // The recording is also buffered here, so finish() can still send it in one piece.
      streamFailed = true;
    }
  };

  const opened = await openCapture(input.microphoneId);
  startedAt = performance.now();
  capture = opened;
  input.onMicrophone({ microphoneId: opened.microphoneId, lost: false });

  if (input.stream) void openLiveStream();

  return {
    switchMicrophone: (microphoneId) => replaceCapture(microphoneId, false),
    finish: async () => {
      ended = true;
      await retiring;
      await capture?.stop();
      if (stream !== null && !streamFailed) {
        try {
          return await stream.finish();
        } catch {
          streamFailed = true;
        }
      }
      return canceled ? "" : transcribeBuffered();
    },
    cancel: () => {
      ended = true;
      canceled = true;
      capture?.cancel();
      stream?.cancel();
    },
  };
}
