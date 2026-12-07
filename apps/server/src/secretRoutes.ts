import { AnswerSecretRequestInput, SecretRequestId } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { jsonError, makeResponders, matchRoute } from "./httpHelpers.ts";
import * as SecretRequestService from "./services/secrets/SecretRequestService.ts";

const { respond } = makeResponders((err) =>
  jsonError(
    err.message,
    err instanceof SecretRequestService.SecretRequestError ? err.httpStatus : 400,
  ),
);

const readAnswer = (request: Request) =>
  Effect.tryPromise(() => request.json()).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(AnswerSecretRequestInput)),
    Effect.mapError(
      () =>
        new Error(
          'Send { "type": "secret", "secret": "<value>" } or { "type": "decline" } as JSON.',
        ),
    ),
  );

export const handleSecretApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<Response | null, never, SecretRequestService.SecretRequestService> =>
  Effect.gen(function* () {
    const method = request.method.toUpperCase();
    const pathname = url.pathname;

    const list = matchRoute(pathname, /^\/api\/threads\/([^/]+)\/secret-requests$/);
    if (method === "GET" && list !== null) {
      const service = yield* SecretRequestService.SecretRequestService;
      return Response.json(yield* service.listPending(ThreadId.make(list[0]!)), {
        headers: { "Cache-Control": "no-store" },
      });
    }

    const answer = matchRoute(pathname, /^\/api\/threads\/([^/]+)\/secret-requests\/([^/]+)$/);
    if (method === "POST" && answer !== null) {
      const service = yield* SecretRequestService.SecretRequestService;
      const threadId = ThreadId.make(answer[0]!);
      const requestId = SecretRequestId.make(answer[1]!);
      return yield* respond(
        readAnswer(request).pipe(
          Effect.flatMap((input) => service.answer(threadId, requestId, input)),
        ),
      );
    }

    return null;
  });
