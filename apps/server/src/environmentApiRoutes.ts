import * as Effect from "effect/Effect";
import { handleEnvironmentProxyRequest } from "./environmentProxy.ts";
import { jsonError } from "./httpHelpers.ts";
import { EnvironmentTransport } from "./services/environment/remote/EnvironmentTransport.ts";
import { isTrustedOrigin } from "./trustedOrigin.ts";

export const handleFleetApiRequest = (request: Request, url: URL) =>
  Effect.gen(function* () {
    if (url.pathname.startsWith("/api/environments/")) {
      const proxied = yield* handleEnvironmentProxyRequest(request, url);
      if (proxied !== null) return proxied;
    }
    if (request.method !== "GET" || url.pathname !== "/api/environments") return null;

    if (!isTrustedOrigin(request.headers.get("origin"), url)) {
      return jsonError("Only Scuttle can request linked environments.", 403);
    }

    const transport = yield* EnvironmentTransport;
    const fresh = request.headers.get("cache-control")?.includes("no-cache") === true;

    return Response.json(yield* transport.listFleet(fresh ? { fresh: true } : undefined));
  });
