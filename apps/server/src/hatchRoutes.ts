import { HatchConnectInput, HatchMachineInput } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { jsonError, makeResponders, readAndDecode } from "./httpHelpers.ts";
import { HatchError } from "./services/hatch/hatchError.ts";
import { HatchService } from "./services/hatch/HatchService.ts";
import { isTrustedOrigin } from "./trustedOrigin.ts";

const { respond } = makeResponders((error) =>
  jsonError(
    error.message,
    error instanceof HatchError && error.reason === "unreachable" ? 502 : 400,
  ),
);

const ROOT = "/api/hatch";

export const handleHatchApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<Response | null, never, HatchService> =>
  Effect.gen(function* () {
    if (!isTrustedOrigin(request.headers.get("origin"), url)) {
      return jsonError("Only Scuttle can manage its hatch connection.", 403);
    }
    const hatch = yield* HatchService;

    switch (`${request.method.toUpperCase()} ${url.pathname}`) {
      case `GET ${ROOT}`:
        return yield* respond(hatch.status());
      case `DELETE ${ROOT}`:
        return yield* respond(hatch.disconnect());
      case `POST ${ROOT}/connect`:
        return yield* respond(
          readAndDecode(request, HatchConnectInput).pipe(
            Effect.flatMap(({ address }) => hatch.connect(address)),
          ),
        );
      case `GET ${ROOT}/sizes`:
        return yield* respond(hatch.sizes());
      case `POST ${ROOT}/machines`:
        return yield* respond(
          readAndDecode(request, HatchMachineInput).pipe(Effect.flatMap(hatch.createMachine)),
          201,
        );
      case `POST ${ROOT}/machines/retry`:
        return yield* respond(hatch.retryMachine());
      default:
        return null;
    }
  });
