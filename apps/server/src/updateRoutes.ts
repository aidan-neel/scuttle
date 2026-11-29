import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { jsonError, matchRoute, readOptionalAndDecode } from "./httpHelpers.ts";
import * as UpdateService from "./services/UpdateService.ts";

const CheckUpdatesBody = Schema.Struct({
  clientBuildId: Schema.optionalKey(Schema.String),
});

const errorStatus = (err: { readonly message: string }): number =>
  err.message.includes("was not found") ? 404 : 400;

export const handleUpdateApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<Response | null, never, UpdateService.UpdateService> =>
  Effect.gen(function* () {
    const method = request.method.toUpperCase();
    const pathname = url.pathname;

    if (method === "GET" && pathname === "/api/updates") {
      const updates = yield* UpdateService.UpdateService;
      const refreshParam = url.searchParams.get("refresh");
      const refresh = refreshParam === "1" || refreshParam === "true";
      const clientBuildId = url.searchParams.get("clientBuildId") ?? undefined;
      const overview = yield* updates.getOverview({
        ...(refresh ? { refresh: true } : {}),
        ...(clientBuildId ? { clientBuildId } : {}),
      });
      return Response.json(overview);
    }

    if (method === "POST" && pathname === "/api/updates/check") {
      const updates = yield* UpdateService.UpdateService;
      return yield* readOptionalAndDecode(request, CheckUpdatesBody, {}).pipe(
        Effect.flatMap((body) =>
          updates.getOverview({
            refresh: true,
            ...(body.clientBuildId ? { clientBuildId: body.clientBuildId } : {}),
          }),
        ),
        Effect.map((overview) => Response.json(overview)),
        Effect.catch((err) => Effect.succeed(jsonError(err.message, 400))),
      );
    }

    if (method === "POST" && pathname === "/api/updates/web/apply") {
      const updates = yield* UpdateService.UpdateService;
      return yield* updates.applyWebUpdate().pipe(
        Effect.map((result) => Response.json(result)),
        Effect.catch((err) => Effect.succeed(jsonError(err.message, errorStatus(err)))),
      );
    }

    const providerCheck = matchRoute(pathname, /^\/api\/updates\/providers\/([^/]+)\/check$/);
    if (method === "POST" && providerCheck !== null) {
      const updates = yield* UpdateService.UpdateService;
      const id = ProviderId.make(providerCheck[0]!);
      return yield* updates.checkProvider(id, { refresh: true }).pipe(
        Effect.map((status) => Response.json(status)),
        Effect.catch((err) => Effect.succeed(jsonError(err.message, errorStatus(err)))),
      );
    }

    const providerApply = matchRoute(pathname, /^\/api\/updates\/providers\/([^/]+)\/apply$/);
    if (method === "POST" && providerApply !== null) {
      const updates = yield* UpdateService.UpdateService;
      const id = ProviderId.make(providerApply[0]!);
      return yield* updates.updateProvider(id).pipe(
        Effect.map((result) => Response.json(result)),
        Effect.catch((err) => Effect.succeed(jsonError(err.message, errorStatus(err)))),
      );
    }

    return null;
  });
