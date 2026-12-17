import {
  AnswerSecretRequestInput,
  SecretRequestId,
  SaveSecretInput,
  VaultSecretId,
} from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { jsonError, makeResponders, matchRoute } from "./httpHelpers.ts";
import * as SecretRequestService from "./services/secrets/SecretRequestService.ts";
import { SecretVaultError, SecretVaultService } from "./services/secrets/SecretVaultService.ts";
import { isTrustedOrigin } from "./trustedOrigin.ts";

const { respond, respondEmpty } = makeResponders((err) =>
  jsonError(
    err.message,
    err instanceof SecretRequestService.SecretRequestError || err instanceof SecretVaultError
      ? err.httpStatus
      : 400,
  ),
);

const readPrivateInput = <A>(request: Request, schema: Schema.Decoder<A>) =>
  Effect.tryPromise(async () => {
    if (request.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json") {
      throw new Error("Expected JSON.");
    }
    return request.json();
  }).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(schema)),
    Effect.mapError(
      () => new Error("Invalid secret request. Check the name and value and send JSON."),
    ),
  );

export const handleSecretApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<
  Response | null,
  never,
  SecretRequestService.SecretRequestService | SecretVaultService
> =>
  Effect.gen(function* () {
    const method = request.method.toUpperCase();
    const pathname = url.pathname;
    const vaultRoute = pathname === "/api/secrets/vault";
    const deletion = /^\/api\/secrets\/vault\/([^/]+)$/.exec(pathname);
    const list = matchRoute(pathname, /^\/api\/threads\/([^/]+)\/secret-requests$/);
    const answer = matchRoute(pathname, /^\/api\/threads\/([^/]+)\/secret-requests\/([^/]+)$/);
    if (!vaultRoute && !deletion && !list && !answer) return null;
    if (!isTrustedOrigin(request.headers.get("origin"), url)) {
      return jsonError("Only Scuttle can access secrets.", 403);
    }

    if (vaultRoute) {
      const vault = yield* SecretVaultService;
      if (method === "GET") return yield* respond(vault.list());
      if (method === "POST")
        return yield* respond(
          readPrivateInput(request, SaveSecretInput).pipe(Effect.flatMap(vault.save)),
        );
    }

    if (method === "DELETE" && deletion) {
      const vault = yield* SecretVaultService;
      const id = deletion[1];
      if (!Schema.is(VaultSecretId)(id)) return jsonError("Invalid vault ID.", 400);
      return yield* respondEmpty(vault.delete(id));
    }

    if (method === "GET" && list !== null) {
      const service = yield* SecretRequestService.SecretRequestService;
      return Response.json(yield* service.listPending(ThreadId.make(list[0]!)));
    }

    if (method === "POST" && answer !== null) {
      const service = yield* SecretRequestService.SecretRequestService;
      const threadId = ThreadId.make(answer[0]!);
      const requestId = SecretRequestId.make(answer[1]!);
      return yield* respond(
        readPrivateInput(request, AnswerSecretRequestInput).pipe(
          Effect.flatMap((input) => service.answer(threadId, requestId, input)),
        ),
      );
    }

    return null;
  }).pipe(
    Effect.tap((response) => Effect.sync(() => response?.headers.set("Cache-Control", "no-store"))),
  );
