import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { jsonError, makeResponders, matchRoute } from "./httpHelpers.ts";
import * as CheckoutFileService from "./services/CheckoutFileService.ts";

const { respond } = makeResponders((err) =>
  jsonError(
    err.message,
    err instanceof CheckoutFileService.CheckoutFileError ? err.httpStatus : 400,
  ),
);

export const handleCheckoutFileApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<Response | null, never, CheckoutFileService.CheckoutFileService> =>
  Effect.gen(function* () {
    const route = matchRoute(url.pathname, /^\/api\/threads\/([^/]+)\/file$/);
    if (request.method.toUpperCase() !== "GET" || route === null) return null;
    const path = url.searchParams.get("path");
    if (path === null || path.length === 0) {
      return jsonError("Pass the checkout-relative file as ?path=apps/web/src/App.tsx.", 400);
    }
    const files = yield* CheckoutFileService.CheckoutFileService;
    return yield* respond(files.read(ThreadId.make(route[0]!), path));
  });
