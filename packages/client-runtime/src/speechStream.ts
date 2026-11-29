import {
  SPEECH_STREAM_MAX_CHUNK_BYTES,
  SPEECH_STREAM_PATH,
  SpeechStreamEvent,
  type SpeechStreamText,
  type SpeechTranscriptionOptions,
} from "@scuttle/contracts";
import { lazyDecode } from "./httpHelpers.ts";

const decodeEvent = lazyDecode(SpeechStreamEvent);
const MAX_CHUNK_SAMPLES = SPEECH_STREAM_MAX_CHUNK_BYTES / Float32Array.BYTES_PER_ELEMENT;
const DEFAULT_FINISH_TIMEOUT_MS = 60_000;

export class SpeechStreamError extends Error {
  override readonly name = "SpeechStreamError";
}

export interface SpeechSocket {
  binaryType: BinaryType;
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
  send: (data: string | ArrayBufferView<ArrayBuffer>) => void;
  close: (code?: number, reason?: string) => void;
}

export interface OpenSpeechStreamInput {
  readonly baseUrl?: string | undefined;
  readonly options: SpeechTranscriptionOptions;
  readonly onUpdate?: (text: SpeechStreamText | null, revision: number) => void;
  readonly createSocket?: (url: string) => SpeechSocket;
  readonly finishTimeoutMs?: number;
}

export interface SpeechStreamHandle {
  readonly ready: Promise<void>;
  readonly sendPcm: (pcm: Float32Array<ArrayBuffer>) => void;
  readonly finish: () => Promise<string>;
  readonly cancel: () => void;
}

export const resolveSpeechStreamUrl = (explicitBaseUrl?: string): string => {
  if (explicitBaseUrl !== undefined && explicitBaseUrl.length > 0) {
    const parsed = new URL(explicitBaseUrl);
    parsed.protocol = parsed.protocol === "https:" ? "wss:" : "ws:";
    parsed.pathname = SPEECH_STREAM_PATH;
    parsed.search = "";
    parsed.hash = "";
    return parsed.toString();
  }
  const protocol = globalThis.location.protocol === "https:" ? "wss:" : "ws:";
  return `${protocol}//${globalThis.location.host}${SPEECH_STREAM_PATH}`;
};

interface Deferred<A> {
  readonly promise: Promise<A>;
  readonly resolve: (value: A) => void;
  readonly reject: (error: Error) => void;
}

const deferred = <A>(): Deferred<A> => {
  let resolve: (value: A) => void = () => undefined;
  let reject: (error: Error) => void = () => undefined;
  const promise = new Promise<A>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  promise.catch(() => undefined);
  return { promise, resolve, reject };
};

export function openSpeechStream(input: OpenSpeechStreamInput): SpeechStreamHandle {
  const socket: SpeechSocket =
    input.createSocket?.(resolveSpeechStreamUrl(input.baseUrl)) ??
    new WebSocket(resolveSpeechStreamUrl(input.baseUrl));
  socket.binaryType = "arraybuffer";
  const ready = deferred<void>();
  const finished = deferred<string>();
  let phase: "connecting" | "ready" | "finishing" | "closed" = "connecting";
  let finishRequested = false;
  let lastRevision = -1;
  let finishTimer: ReturnType<typeof setTimeout> | null = null;
  const pending: Float32Array<ArrayBuffer>[] = [];

  const close = () => {
    if (finishTimer !== null) clearTimeout(finishTimer);
    finishTimer = null;
    phase = "closed";
    socket.onopen = socket.onmessage = socket.onerror = socket.onclose = null;
    socket.close();
  };

  const fail = (message: string) => {
    if (phase === "closed") return;
    const error = new SpeechStreamError(message);
    ready.reject(error);
    finished.reject(error);
    close();
  };

  const sendChunks = (pcm: Float32Array<ArrayBuffer>) => {
    for (let start = 0; start < pcm.length; start += MAX_CHUNK_SAMPLES) {
      socket.send(pcm.subarray(start, Math.min(pcm.length, start + MAX_CHUNK_SAMPLES)));
    }
  };

  const sendFinish = () => {
    phase = "finishing";
    socket.send(JSON.stringify({ type: "finish" }));
  };

  const onEvent = (event: SpeechStreamEvent) => {
    switch (event.type) {
      case "ready":
        if (phase !== "connecting") return;
        phase = "ready";
        for (const chunk of pending.splice(0)) sendChunks(chunk);
        ready.resolve();
        if (finishRequested) sendFinish();
        return;
      case "update":
        if (event.revision <= lastRevision) return;
        lastRevision = event.revision;
        input.onUpdate?.(event.text, event.revision);
        return;
      case "finished":
        finished.resolve(event.text);
        close();
        return;
      case "error":
        fail(event.message);
        return;
    }
  };

  socket.onopen = () => socket.send(JSON.stringify({ type: "start", options: input.options }));
  socket.onmessage = (message) => {
    if (typeof message.data !== "string") return;
    try {
      onEvent(decodeEvent(JSON.parse(message.data)));
    } catch {
      fail("Speech stream sent a message Scuttle could not read.");
    }
  };
  socket.onerror = () => fail("Speech stream connection failed.");
  socket.onclose = () => fail("Speech stream closed before the transcript finished.");

  return {
    ready: ready.promise,
    sendPcm: (pcm) => {
      if (pcm.length === 0 || finishRequested) return;
      if (phase === "ready") sendChunks(pcm);
      else if (phase === "connecting") pending.push(pcm);
    },
    finish: () => {
      if (!finishRequested && phase !== "closed") {
        finishRequested = true;
        finishTimer = setTimeout(
          () => fail("Speech stream timed out waiting for the final transcript."),
          input.finishTimeoutMs ?? DEFAULT_FINISH_TIMEOUT_MS,
        );
        if (phase === "ready") sendFinish();
      }
      return finished.promise;
    },
    cancel: () => {
      if (phase === "closed") return;
      const error = new SpeechStreamError("Speech stream cancelled.");
      ready.reject(error);
      finished.reject(error);
      close();
    },
  };
}
