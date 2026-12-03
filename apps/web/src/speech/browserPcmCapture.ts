import { SPEECH_SAMPLE_RATE } from "@scuttle/contracts";
import { DEFAULT_MICROPHONE_ID } from "./microphoneModel.ts";
import { concatPcm, createPcmResampler, rmsLevel } from "./pcmResampler.ts";
import { PCM_WORKLET_PROCESSOR, pcmWorkletUrl } from "./pcmWorklet.ts";

export const MAX_DICTATION_MS = 5 * 60_000 - 2_000;
const FLUSH_TIMEOUT_MS = 250;

export type VoiceCaptureErrorKind = "unsupported" | "permission-denied" | "no-device" | "failed";

export class VoiceCaptureError extends Error {
  override readonly name = "VoiceCaptureError";
  constructor(
    readonly kind: VoiceCaptureErrorKind,
    readonly title: string,
    readonly detail: string,
  ) {
    super(`${title}. ${detail}`);
  }
}

export interface PcmCaptureOptions {
  readonly microphoneId: string;
  readonly onChunk: (pcm: Float32Array<ArrayBuffer>) => void;
  readonly onLevel?: (level: number, elapsedMs: number) => void;
  readonly onLimit?: () => void;
  readonly onDisconnect?: () => void;
  readonly maxDurationMs?: number;
}

export interface PcmCapture {
  readonly microphoneId: string;
  readonly stop: () => Promise<void>;
  readonly cancel: () => void;
}

const unsupportedCapture = () =>
  new VoiceCaptureError(
    "unsupported",
    "This browser can’t record audio here",
    "Use the desktop app or open Scuttle over HTTPS.",
  );

// Safari's OverconstrainedError is not an Error.
const errorName = (error: unknown): string =>
  typeof error === "object" && error !== null && "name" in error ? String(error.name) : "";

const describeMediaError = (error: unknown): VoiceCaptureError => {
  const name = errorName(error);
  if (name === "NotAllowedError" || name === "SecurityError") {
    return new VoiceCaptureError(
      "permission-denied",
      "Microphone access is blocked",
      "Allow it in your browser or system settings, then try again.",
    );
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return new VoiceCaptureError(
      "no-device",
      "No microphone found",
      "Connect one, then try again.",
    );
  }
  return new VoiceCaptureError(
    "failed",
    "The microphone could not start",
    error instanceof Error && error.message ? error.message : "Try again or pick another one.",
  );
};

const audioConstraints = (microphoneId: string): MediaTrackConstraints => ({
  ...(microphoneId !== DEFAULT_MICROPHONE_ID && microphoneId !== ""
    ? { deviceId: { exact: microphoneId } }
    : {}),
  channelCount: 1,
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
});

interface OpenMicrophone {
  readonly stream: MediaStream;
  readonly microphoneId: string;
}

const openMicrophone = async (microphoneId: string): Promise<OpenMicrophone> => {
  const media = typeof navigator === "undefined" ? undefined : navigator.mediaDevices;
  if (media?.getUserMedia === undefined) {
    throw unsupportedCapture();
  }
  try {
    const stream = await media.getUserMedia({ audio: audioConstraints(microphoneId) });
    return { stream, microphoneId };
  } catch (error) {
    if (errorName(error) === "OverconstrainedError" && microphoneId !== DEFAULT_MICROPHONE_ID) {
      return openMicrophone(DEFAULT_MICROPHONE_ID);
    }
    throw describeMediaError(error);
  }
};

export async function requestMicrophoneAccess(): Promise<void> {
  const { stream } = await openMicrophone(DEFAULT_MICROPHONE_ID);
  for (const track of stream.getTracks()) track.stop();
}

const openGraph = (
  stream: MediaStream,
): { context: AudioContext; source: MediaStreamAudioSourceNode } => {
  try {
    const context = new AudioContext({
      sampleRate: SPEECH_SAMPLE_RATE,
      latencyHint: "interactive",
    });
    try {
      return { context, source: context.createMediaStreamSource(stream) };
    } catch {
      void context.close();
    }
  } catch {
    // Some engines reject a fixed sample rate; fall through to the device rate.
  }
  const context = new AudioContext({ latencyHint: "interactive" });
  return { context, source: context.createMediaStreamSource(stream) };
};

export async function startPcmCapture(options: PcmCaptureOptions): Promise<PcmCapture> {
  if (typeof AudioContext === "undefined" || typeof AudioWorkletNode === "undefined") {
    throw unsupportedCapture();
  }
  const { stream, microphoneId } = await openMicrophone(options.microphoneId);
  let graph: ReturnType<typeof openGraph>;
  try {
    graph = openGraph(stream);
    await graph.context.audioWorklet.addModule(pcmWorkletUrl());
  } catch (error) {
    for (const track of stream.getTracks()) track.stop();
    throw describeMediaError(error);
  }
  const { context, source } = graph;
  if (!stream.active) {
    void context.close().catch(() => undefined);
    throw describeMediaError(new DOMException("It was unplugged.", "NotFoundError"));
  }
  const node = new AudioWorkletNode(context, PCM_WORKLET_PROCESSOR, {
    numberOfInputs: 1,
    numberOfOutputs: 1,
    outputChannelCount: [1],
  });
  const sink = context.createGain();
  sink.gain.value = 0;
  source.connect(node);
  node.connect(sink);
  sink.connect(context.destination);

  const resampler = createPcmResampler(context.sampleRate, SPEECH_SAMPLE_RATE);
  const startedAt = performance.now();
  const maxDurationMs = options.maxDurationMs ?? MAX_DICTATION_MS;
  let stopping = false;
  let done = false;
  let limitReached = false;
  let onFlushed: (() => void) | null = null;

  const emit = (samples: Float32Array) => {
    const pcm = resampler.push(samples);
    if (pcm.length > 0) options.onChunk(pcm);
    const elapsedMs = performance.now() - startedAt;
    options.onLevel?.(rmsLevel(samples), elapsedMs);
    if (!limitReached && elapsedMs >= maxDurationMs) {
      limitReached = true;
      options.onLimit?.();
    }
  };

  node.port.onmessage = (event: MessageEvent<unknown>) => {
    if (done) return;
    const data = event.data;
    if (data instanceof Float32Array) emit(data);
    else if (typeof data === "object" && data !== null && "flushed" in data) {
      if (data.flushed instanceof Float32Array) emit(data.flushed);
      onFlushed?.();
    }
  };

  for (const track of stream.getAudioTracks()) {
    track.addEventListener("ended", () => {
      if (!done && !stopping) options.onDisconnect?.();
    });
  }

  const teardown = () => {
    done = true;
    node.port.onmessage = null;
    source.disconnect();
    node.disconnect();
    sink.disconnect();
    for (const track of stream.getTracks()) track.stop();
    void context.close().catch(() => undefined);
  };

  return {
    microphoneId,
    stop: async () => {
      if (done) return;
      stopping = true;
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, FLUSH_TIMEOUT_MS);
        onFlushed = () => {
          clearTimeout(timer);
          resolve();
        };
        node.port.postMessage("flush");
      });
      const tail = resampler.flush();
      if (tail.length > 0) options.onChunk(tail);
      teardown();
    },
    cancel: () => {
      if (!done) teardown();
    },
  };
}

export interface PcmClipRecorder {
  readonly stop: () => Promise<Float32Array<ArrayBuffer>>;
  readonly cancel: () => void;
}

export async function recordPcmClip(input: {
  readonly microphoneId: string;
  readonly maxDurationMs: number;
  readonly onLevel?: (level: number, elapsedMs: number) => void;
  readonly onLimit?: () => void;
}): Promise<PcmClipRecorder> {
  const chunks: Float32Array[] = [];
  const capture = await startPcmCapture({
    microphoneId: input.microphoneId,
    maxDurationMs: input.maxDurationMs,
    onChunk: (pcm) => chunks.push(pcm),
    ...(input.onLevel ? { onLevel: input.onLevel } : {}),
    ...(input.onLimit ? { onLimit: input.onLimit } : {}),
  });
  return {
    stop: async () => {
      await capture.stop();
      return concatPcm(chunks);
    },
    cancel: capture.cancel,
  };
}

export interface MicMonitor {
  readonly stop: () => void;
}

const MONITOR_LEVEL_INTERVAL_MS = 45;

export async function startMicMonitor(input: {
  readonly microphoneId: string;
  readonly onLevel: (level: number) => void;
}): Promise<MicMonitor> {
  if (typeof AudioContext === "undefined") {
    throw unsupportedCapture();
  }
  const { stream } = await openMicrophone(input.microphoneId);
  let context: AudioContext;
  let source: MediaStreamAudioSourceNode;
  try {
    context = new AudioContext({ latencyHint: "interactive" });
    source = context.createMediaStreamSource(stream);
  } catch (error) {
    for (const track of stream.getTracks()) track.stop();
    throw describeMediaError(error);
  }
  const analyser = context.createAnalyser();
  analyser.fftSize = 2048;
  const sink = context.createGain();
  sink.gain.value = 0;
  source.connect(analyser);
  analyser.connect(sink);
  sink.connect(context.destination);
  void context.resume().catch(() => undefined);

  const samples = new Float32Array(analyser.fftSize);
  let lastEmit = 0;
  let frame = requestAnimationFrame(function tick(now) {
    if (now - lastEmit >= MONITOR_LEVEL_INTERVAL_MS) {
      lastEmit = now;
      analyser.getFloatTimeDomainData(samples);
      input.onLevel(rmsLevel(samples));
    }
    frame = requestAnimationFrame(tick);
  });

  let stopped = false;
  return {
    stop: () => {
      if (stopped) return;
      stopped = true;
      cancelAnimationFrame(frame);
      source.disconnect();
      analyser.disconnect();
      sink.disconnect();
      for (const track of stream.getTracks()) track.stop();
      void context.close().catch(() => undefined);
    },
  };
}

export async function listMediaDevices(): Promise<ReadonlyArray<MediaDeviceInfo> | null> {
  const media = typeof navigator === "undefined" ? undefined : navigator.mediaDevices;
  if (media?.enumerateDevices === undefined) return null;
  return media.enumerateDevices().catch(() => null);
}
