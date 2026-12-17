import { SelfDevAckInput, SelfDevApplyInput, UpdateSelfDevSettingsInput } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { jsonError, makeResponders, readAndDecode, readOptionalAndDecode } from "./httpHelpers.ts";
import { SelfDevelopmentError, SelfDevelopmentService } from "./services/SelfDevelopmentService.ts";
import { isTrustedOrigin } from "./trustedOrigin.ts";

const { respond } = makeResponders((error) =>
  jsonError(error.message, error instanceof SelfDevelopmentError ? error.status : 400),
);

export const handleSelfDevApiRequest = (request: Request, url: URL) =>
  Effect.gen(function* () {
    if (!isTrustedOrigin(request.headers.get("origin"), url))
      return jsonError("Use the local Scuttle app to manage live builds.", 403);

    const service = yield* SelfDevelopmentService;
    switch (request.method + " " + url.pathname) {
      case "GET /api/self-dev":
        return yield* respond(service.getStatus());
      case "PATCH /api/self-dev/settings":
        return yield* respond(
          readAndDecode(request, UpdateSelfDevSettingsInput).pipe(
            Effect.flatMap(service.updateSettings),
          ),
        );
      case "POST /api/self-dev/apply":
        return yield* respond(
          readOptionalAndDecode(request, SelfDevApplyInput, {}).pipe(Effect.flatMap(service.apply)),
        );
      case "POST /api/self-dev/ack":
        return yield* respond(
          readAndDecode(request, SelfDevAckInput).pipe(
            Effect.flatMap((body) => service.ack(body.generationId)),
          ),
        );
      case "POST /api/self-dev/revert":
        return yield* respond(service.revert());
      default:
        return null;
    }
  });
