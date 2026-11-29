import {
  SPEECH_MAX_OPTIONS_BYTES,
  SPEECH_STREAM_MAX_CHUNK_BYTES,
  SpeechStreamCommand,
  type SpeechStreamEvent,
} from "@scuttle/contracts";
import type { ServerWebSocket } from "bun";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { SpeechOperationError, type SpeechError } from "./speechErrors.ts";
import * as SpeechService from "./SpeechService.ts";

const DEFAULT_IDLE_TIMEOUT_MS = 15_000;
const MAX_SESSION_TIMEOUT_MS = 10 * 60_000;

const decodeCommand = Schema.decodeUnknownEffect(Schema.fromJsonString(SpeechStreamCommand));

export interface SpeechSocketRuntime {
  readonly runFork: <A, E>(
    effect: Effect.Effect<A, E, SpeechService.SpeechService>,
  ) => Fiber.Fiber<A, unknown>;
}

export interface VoiceSocketSession {
  readonly open: (ws: ServerWebSocket<unknown>) => void;
  readonly message: (raw: string | ArrayBuffer | Uint8Array) => void;
  readonly close: () => void;
}

export interface VoiceSocketSessionOptions {
  readonly idleTimeoutMs?: number;
}

const formatStreamError = (cause: unknown): string => {
  if (cause instanceof SpeechOperationError) {
    return "Live transcription failed. Please try recording again.";
  }
  if (cause instanceof Error && cause.message.length > 0) {
    const tagged = cause as Partial<SpeechError>;
    if (tagged._tag && tagged._tag.startsWith("Speech")) {
      return cause.message;
    }
  }
  return "Live transcription failed. Please try recording again.";
};

export const createVoiceSocketSession = (
  runtime: SpeechSocketRuntime,
  options?: VoiceSocketSessionOptions,
): VoiceSocketSession => {
  const idleTimeoutMs = options?.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS;
  let fiber: Fiber.Fiber<void, unknown> | undefined;
  let enqueue: ((frame: string | Uint8Array) => void) | undefined;
  const earlyFrames: Array<string | Uint8Array> = [];
  let closed = false;

  const normalizeFrame = (raw: string | ArrayBuffer | Uint8Array): string | Uint8Array => {
    if (typeof raw === "string") return raw;
    if (raw instanceof Uint8Array) return new Uint8Array(raw);
    return new Uint8Array(raw);
  };

  return {
    open: (ws) => {
      if (closed || fiber) return;

      const program = Effect.scoped(
        Effect.gen(function* () {
          const scope = yield* Effect.scope;
          const speech = yield* SpeechService.SpeechService;
          const pending = yield* Queue.unbounded<string | Uint8Array>();
          const activity = yield* Queue.sliding<void>(1);

          let stream: SpeechService.SpeechStream | undefined;
          let ended = false;
          let unanswered = 0;

          const send = (event: SpeechStreamEvent) => {
            if (closed) return;
            try {
              ws.send(JSON.stringify(event));
            } catch {
              // Socket may already be closing.
            }
          };

          const closeSocket = (code: number, reason?: string) => {
            if (closed) return;
            try {
              ws.close(code, reason);
            } catch {
              // Socket may already be closed.
            }
          };

          const fail = (message: string) => {
            if (ended) return;
            ended = true;
            send({ type: "error", message });
            closeSocket(1008, "Speech stream ended");
          };

          const receive = (data: string | Uint8Array): Effect.Effect<void> => {
            if (ended || closed) return Effect.void;
            return Effect.gen(function* () {
              if (typeof data === "string") {
                if (Buffer.byteLength(data, "utf8") > SPEECH_MAX_OPTIONS_BYTES) {
                  fail("Invalid speech stream command.");
                  return;
                }
                const command = yield* decodeCommand(data).pipe(
                  Effect.mapError(() => new Error("Invalid speech stream command.")),
                );
                if (command.type === "start") {
                  if (stream) {
                    fail("Speech stream already started.");
                    return;
                  }
                  stream = yield* speech.startStream(command.options).pipe(Scope.provide(scope));
                  send({ type: "ready" });
                  return;
                }
                if (!stream) {
                  fail("Start speech transcription before finishing.");
                  return;
                }
                const text = yield* stream.finish;
                ended = true;
                send({ type: "finished", text });
                closeSocket(1000);
                return;
              }

              if (data.byteLength > SPEECH_STREAM_MAX_CHUNK_BYTES) {
                fail("Speech audio chunk is too large.");
                return;
              }
              if (!stream) {
                fail("Start speech transcription before sending audio.");
                return;
              }
              const update = yield* stream.feed(data);
              send({ type: "update", ...update });
            }).pipe(
              Effect.catch((cause) =>
                Effect.logError("live transcription operation failed", { cause }).pipe(
                  Effect.andThen(
                    Effect.sync(() => {
                      const msg =
                        cause instanceof Error &&
                        (cause.message === "Invalid speech stream command." ||
                          cause.message.startsWith("Speech"))
                          ? cause.message
                          : formatStreamError(cause);
                      fail(msg);
                    }),
                  ),
                ),
              ),
            );
          };

          enqueue = (frame) => {
            unanswered += 1;
            Queue.offerUnsafe(activity, undefined);
            Queue.offerUnsafe(pending, frame);
          };

          for (const frame of earlyFrames.splice(0, earlyFrames.length)) {
            enqueue(frame);
          }

          const idle = Effect.gen(function* () {
            while (true) {
              const heard = yield* Queue.take(activity).pipe(
                Effect.timeoutOption(Duration.millis(idleTimeoutMs)),
              );
              if (Option.isNone(heard) && unanswered === 0) return;
            }
          });

          const read = Effect.forever(
            Queue.take(pending).pipe(
              Effect.flatMap(receive),
              Effect.ensuring(
                Effect.sync(() => {
                  unanswered = Math.max(0, unanswered - 1);
                  Queue.offerUnsafe(activity, undefined);
                }),
              ),
            ),
          );

          yield* Effect.raceFirst(read, idle).pipe(
            Effect.timeoutOrElse({
              duration: Duration.millis(MAX_SESSION_TIMEOUT_MS),
              orElse: () => Effect.void,
            }),
            Effect.ensuring(
              Effect.sync(() => {
                if (!ended && !closed) {
                  closeSocket(1000, "Speech stream ended");
                }
              }),
            ),
            Effect.ignore,
          );
        }),
      );

      fiber = runtime.runFork(program);
    },
    message: (raw) => {
      if (closed) return;
      const frame = normalizeFrame(raw);
      if (enqueue) {
        enqueue(frame);
      } else {
        earlyFrames.push(frame);
      }
    },
    close: () => {
      if (closed) return;
      closed = true;
      enqueue = undefined;
      earlyFrames.length = 0;
      if (fiber) {
        fiber.interruptUnsafe();
        fiber = undefined;
      }
    },
  };
};
