import {
  SPEECH_MAX_OPTIONS_BYTES,
  SpeechModelLinkRequest,
  SpeechModelRequest,
  SpeechSettingsPatch,
  SpeechTranscriptionOptions,
  UpdateProjectDictionaryInput,
} from "@scuttle/contracts";
import { decodeSpeechPcmRequest } from "@scuttle/shared/speech";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { jsonError, matchRoute, readAndDecode } from "../httpHelpers.ts";
import * as SpeechService from "./SpeechService.ts";

const MAX_TRANSCRIBE_BODY_BYTES = SpeechService.MAX_SPEECH_BYTES + SPEECH_MAX_OPTIONS_BYTES + 4;

const decodeTranscriptionOptions = Schema.decodeUnknownEffect(SpeechTranscriptionOptions);

const errorStatus = (error: SpeechService.SpeechError | Error): number => {
  if (error instanceof SpeechService.SpeechModelNotFoundError) return 404;
  if (
    error instanceof SpeechService.SpeechBusyError ||
    error instanceof SpeechService.SpeechDownloadCancelledError
  ) {
    return 409;
  }
  if (error instanceof SpeechService.SpeechOperationError) return 500;
  return 400;
};

const respond = <A, R>(
  effect: Effect.Effect<A, SpeechService.SpeechError | Error, R>,
  status = 200,
) =>
  effect.pipe(
    Effect.map((body) => Response.json(body, { status })),
    Effect.catch((error) => Effect.succeed(jsonError(error.message, errorStatus(error)))),
  );

export const handleSpeechApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<Response | null, never, SpeechService.SpeechService> =>
  Effect.gen(function* () {
    const method = request.method.toUpperCase();
    const pathname = url.pathname;
    if (!pathname.startsWith("/api/speech/") && pathname !== "/api/speech") {
      return null;
    }

    const speech = yield* SpeechService.SpeechService;

    if (method === "GET" && pathname === "/api/speech/status") {
      return yield* respond(speech.status);
    }

    if (method === "GET" && pathname === "/api/speech/models") {
      return yield* respond(speech.models(url.searchParams.get("benchmarks") === "1"));
    }

    if (method === "POST" && pathname === "/api/speech/models/download") {
      return yield* respond(
        readAndDecode(request, SpeechModelRequest).pipe(
          Effect.flatMap((body) => speech.downloadModel(body.modelId)),
        ),
      );
    }

    if (method === "POST" && pathname === "/api/speech/models/cancel") {
      return yield* respond(
        readAndDecode(request, SpeechModelRequest).pipe(
          Effect.flatMap((body) => speech.cancelDownload(body.modelId)),
        ),
      );
    }

    if (method === "POST" && pathname === "/api/speech/models/select") {
      return yield* respond(
        readAndDecode(request, SpeechModelRequest).pipe(
          Effect.flatMap((body) => speech.selectModel(body.modelId)),
        ),
      );
    }

    if (method === "POST" && pathname === "/api/speech/models/remove") {
      return yield* respond(
        readAndDecode(request, SpeechModelRequest).pipe(
          Effect.flatMap((body) => speech.removeModel(body.modelId)),
        ),
      );
    }

    if (method === "POST" && pathname === "/api/speech/models/link") {
      return yield* respond(
        readAndDecode(request, SpeechModelLinkRequest).pipe(
          Effect.flatMap((body) => speech.linkModels(body.path)),
        ),
      );
    }

    if (method === "POST" && pathname === "/api/speech/prepare") {
      return yield* speech.prepareModel.pipe(
        Effect.map(() => new Response(null, { status: 204 })),
        Effect.catch((error) => Effect.succeed(jsonError(error.message, errorStatus(error)))),
      );
    }

    if (method === "GET" && pathname === "/api/speech/settings") {
      return yield* respond(speech.getSettings);
    }

    if (method === "PUT" && pathname === "/api/speech/settings") {
      return yield* respond(
        readAndDecode(request, SpeechSettingsPatch).pipe(
          Effect.flatMap((patch) => speech.updateSettings(patch)),
        ),
      );
    }

    const projectDictionary = matchRoute(
      pathname,
      /^\/api\/speech\/projects\/([^/]+)\/dictionary$/,
    );
    if (projectDictionary !== null) {
      const projectId = projectDictionary[0]!;
      if (method === "GET") {
        return yield* respond(speech.getProjectDictionary(projectId));
      }
      if (method === "PUT") {
        return yield* respond(
          readAndDecode(request, UpdateProjectDictionaryInput).pipe(
            Effect.flatMap((body) => speech.updateProjectDictionary(projectId, body.words)),
          ),
        );
      }
    }

    if (method === "POST" && pathname === "/api/speech/transcribe") {
      return yield* respond(
        Effect.gen(function* () {
          const contentLength = Number(request.headers.get("content-length"));
          if (Number.isFinite(contentLength) && contentLength > MAX_TRANSCRIBE_BODY_BYTES) {
            return yield* Effect.fail(new Error("Speech audio payload exceeds maximum size."));
          }
          const rawBytes = new Uint8Array(
            yield* Effect.tryPromise({
              try: () => request.arrayBuffer(),
              catch: () => new Error("Failed to read speech request body."),
            }),
          );
          if (rawBytes.byteLength > MAX_TRANSCRIBE_BODY_BYTES) {
            return yield* Effect.fail(new Error("Speech audio payload exceeds maximum size."));
          }
          const decoded = yield* Effect.try({
            try: () => decodeSpeechPcmRequest(rawBytes),
            catch: (cause) =>
              new Error(cause instanceof Error ? cause.message : "Invalid speech audio request."),
          });
          const options = yield* decodeTranscriptionOptions(decoded.rawOptions).pipe(
            Effect.mapError(() => new Error("Speech options did not match expected schema.")),
          );
          const text = yield* speech.transcribe(decoded.pcm, options);
          return { text };
        }),
      );
    }

    return null;
  });
