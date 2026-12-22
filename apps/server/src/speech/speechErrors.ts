import { SPEECH_SAMPLE_RATE } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { safeErrorLine } from "../providers/loginOutput.ts";

export const MAX_SPEECH_DURATION_SECONDS = 5 * 60;
export const MAX_SPEECH_BYTES =
  SPEECH_SAMPLE_RATE * Float32Array.BYTES_PER_ELEMENT * MAX_SPEECH_DURATION_SECONDS;

export class SpeechInvalidAudioError extends Schema.TaggedError<SpeechInvalidAudioError>()(
  "SpeechInvalidAudioError",
  { byteLength: Schema.Number, message: Schema.String },
) {}

export function decodeSpeechPcm(pcmBytes: Uint8Array): Float32Array {
  if (
    pcmBytes.byteLength === 0 ||
    pcmBytes.byteLength > MAX_SPEECH_BYTES ||
    pcmBytes.byteLength % Float32Array.BYTES_PER_ELEMENT !== 0
  ) {
    throw new SpeechInvalidAudioError({
      byteLength: pcmBytes.byteLength,
      message: "audio must contain at most five minutes of 16 kHz mono Float32 PCM",
    });
  }
  const pcm = new Float32Array(Uint8Array.from(pcmBytes).buffer);
  for (const sample of pcm) {
    if (!Number.isFinite(sample) || sample < -1 || sample > 1) {
      throw new SpeechInvalidAudioError({
        byteLength: pcmBytes.byteLength,
        message: "audio contains an invalid PCM sample",
      });
    }
  }
  return pcm;
}

export class SpeechModelDownloadError extends Schema.TaggedError<SpeechModelDownloadError>()(
  "SpeechModelDownloadError",
  {
    modelId: Schema.String,
    reason: Schema.Literals(["status", "range", "size", "verification", "io"]),
    status: Schema.optional(Schema.Number),
    detail: Schema.optional(Schema.String),
  },
) {
  override get message(): string {
    switch (this.reason) {
      case "status":
        return `Speech model download failed (HTTP ${this.status}).`;
      case "range":
        return "Speech model download could not resume. Retry the download.";
      case "size":
        return "Speech model file has the wrong size. Download it again.";
      case "verification":
        return "Speech model checksum mismatch. Download it again.";
      case "io":
        return "Speech model file could not be read or written.";
    }
  }
}

export class SpeechOperationError extends Schema.TaggedError<SpeechOperationError>()(
  "SpeechOperationError",
  { operation: Schema.String, cause: Schema.Defect() },
) {
  override get message(): string {
    if (this.cause instanceof SpeechModelDownloadError) {
      if (this.cause.reason === "io" && this.operation === "model download") {
        return "Speech model download failed. Check your connection and available disk space.";
      }
      return this.cause.message;
    }
    if (this.operation === "native engine startup")
      return "Speech engine could not start. Repair or reinstall Scuttle.";
    if (this.operation === "model loading timeout") return "Speech model loading timed out.";
    if (this.operation === "model preparation")
      return "Speech engine could not load the selected model.";
    return `Speech ${this.operation} failed.`;
  }
}

export class SpeechUnsupportedPlatformError extends Schema.TaggedError<SpeechUnsupportedPlatformError>()(
  "SpeechUnsupportedPlatformError",
  { platform: Schema.String, architecture: Schema.String },
) {
  override get message(): string {
    return `Speech transcription is not supported on ${this.platform}-${this.architecture}.`;
  }
}

export class SpeechBusyError extends Schema.TaggedError<SpeechBusyError>()("SpeechBusyError", {
  operation: Schema.String,
}) {
  override get message(): string {
    return `Speech engine is busy during ${this.operation}.`;
  }
}

export class SpeechModelNotFoundError extends Schema.TaggedError<SpeechModelNotFoundError>()(
  "SpeechModelNotFoundError",
  { modelId: Schema.String },
) {
  override get message(): string {
    return `Speech model "${this.modelId}" was not found.`;
  }
}

export class SpeechDownloadCancelledError extends Schema.TaggedError<SpeechDownloadCancelledError>()(
  "SpeechDownloadCancelledError",
  { modelId: Schema.String },
) {
  override get message(): string {
    return `Speech model download "${this.modelId}" was cancelled.`;
  }
}

export type SpeechError =
  | SpeechOperationError
  | SpeechInvalidAudioError
  | SpeechUnsupportedPlatformError
  | SpeechModelNotFoundError
  | SpeechDownloadCancelledError
  | SpeechBusyError;

const isSpeechError = Schema.is(
  Schema.Union([
    SpeechInvalidAudioError,
    SpeechUnsupportedPlatformError,
    SpeechBusyError,
    SpeechModelNotFoundError,
    SpeechDownloadCancelledError,
    SpeechOperationError,
  ]),
);

export const toSpeechError = (operation: string, cause: unknown): SpeechError =>
  isSpeechError(cause) ? cause : new SpeechOperationError({ operation, cause });

export const logSpeechFailure = (error: SpeechError) => {
  if (!(error instanceof SpeechOperationError)) return Effect.void;
  const cause = error.cause;
  const detail =
    cause instanceof SpeechModelDownloadError
      ? (cause.detail ?? cause.message)
      : cause instanceof Error
        ? cause.message
        : String(cause);
  return Effect.logError(error.message, {
    operation: error.operation,
    detail: safeErrorLine(detail.replace(/https?:\/\/\S+/gi, "[url]")),
  });
};

export const trySpeechOperation = <A>(operation: string, run: () => A) =>
  Effect.try({ try: run, catch: (cause) => new SpeechOperationError({ operation, cause }) });
