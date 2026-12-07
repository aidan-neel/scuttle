import * as Effect from "effect/Effect";
import * as UsageLimitService from "./services/UsageLimitService.ts";

export const handleUsageLimitApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<Response | null, never, UsageLimitService.UsageLimitService> =>
  Effect.gen(function* () {
    if (request.method.toUpperCase() !== "GET" || url.pathname !== "/api/usage/limits") return null;

    const usageLimits = yield* UsageLimitService.UsageLimitService;
    const refresh = url.searchParams.get("refresh") === "1";
    const report = yield* usageLimits.list({ refresh });

    return Response.json(report);
  });
