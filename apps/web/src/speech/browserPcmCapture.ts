import { SPEECH_SAMPLE_RATE } from "@scuttle/contracts";
import { concatPcm, createPcmResampler, rmsLevel } from "./pcmResampler.ts";
import { PCM_WORKLET_PROCESSOR, pcmWorkletUrl } from "./pcmWorklet.ts";

export const MAX_DICTATION_MS = 5 * 60_000 - 2_000;
const FLUSH_TIMEOUT_MS = 250;

export type VoiceCaptureErrorKind = "unsupported" | "permission-denied" | "no-device" | "failed";

export class VoiceCaptureError extends Error {
  override readonly name = "VoiceCaptureError";
  constructor(
    readonly kind: VoiceCaptureErrorKind,
    message: string,
  ) {
    super(message);
  }
}

export interface PcmCaptureOptions {
  readonly microphoneId: string;
  readonly onChunk: (pcm: Float32Array<ArrayBuffer>) => void;
  readonly onLevel?: (level: number, elapsedMs: number) => void;
  readonly onLimit?: () => void;
  readonly maxDurationMs?: number;
}

export interface PcmCapture {
  readonly stop: () => Promise<void>;
  readonly cancel: () => void;
}

const describeMediaError = (error: unknown): VoiceCaptureError => {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError" || name === "SecurityError") {
    return new VoiceCaptureError(
      "permission-denied",
      "Microphone access is blocked. Allow it in your browser or system settings, then try again.",
    );
  }
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return new VoiceCaptureError(
      "no-device",
      "No microphone was found. Connect one or pick another in Settings → Voice.",
    );
  }
  return new VoiceCaptureError(
    "failed",
    error instanceof Error && error.message ? error.message : "The microphone could not start.",
  );
};

const audioConstraints = (microphoneId: string): MediaTrackConstraints => ({
  ...(microphoneId !== "default" && microphoneId !== ""
    ? { deviceId: { exact: microphoneId } }
    : {}),
  channelCount: 1,
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
});

const openMicrophone = async (microphoneId: string): Promise<MediaStream> => {
  const media = typeof navigator === "undefined" ? undefined : navigator.mediaDevices;
  if (media?.getUserMedia === undefined) {
    throw new VoiceCaptureError(
      "unsupported",
      "This browser cannot record audio here. Use the desktop app or open Scuttle over HTTPS.",
    );
  }
  try {
    return await media.getUserMedia({ audio: audioConstraints(microphoneId) });
  } catch (error) {
    if (error instanceof DOMException && error.name === "OverconstrainedError") {
      return media.getUserMedia({ audio: audioConstraints("default") }).catch((retry: unknown) => {
        throw describeMediaError(retry);
      });
    }
    throw describeMediaError(error);
  }
};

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
    throw new VoiceCaptureError("unsupported", "This browser does not support audio capture.");
  }
  const stream = await openMicrophone(options.microphoneId);
  let graph: ReturnType<typeof openGraph>;
  try {
    graph = openGraph(stream);
    await graph.context.audioWorklet.addModule(pcmWorkletUrl());
  } catch (error) {
    for (const track of stream.getTracks()) track.stop();
    throw describeMediaError(error);
  }
  const { context, source } = graph;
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
    stop: async () => {
      if (done) return;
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
    throw new VoiceCaptureError("unsupported", "This browser does not support audio capture.");
  }
  const stream = await openMicrophone(input.microphoneId);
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
  source.connect(analyser);
  analyser.connect(context.destination);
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
      for (const track of stream.getTracks()) track.stop();
      void context.close().catch(() => undefined);
    },
  };
}

export async function listMicrophones(): Promise<ReadonlyArray<MediaDeviceInfo>> {
  const media = typeof navigator === "undefined" ? undefined : navigator.mediaDevices;
  if (media?.enumerateDevices === undefined) return [];
  const devices = await media.enumerateDevices().catch(() => []);
  return devices.filter((device) => device.kind === "audioinput" && device.deviceId !== "");
}
