import { CloudStateId, EnvironmentUpdateRequestId, UpdateSettings } from "@scuttle/contracts";
import { ProviderId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  badRequest,
  describeSchemaError,
  matchRoute,
  notFoundByMessage,
  readAndDecode,
  readOptionalAndDecode,
} from "./httpHelpers.ts";
import * as FleetUpdateService from "./services/FleetUpdateService.ts";
import * as UpdateService from "./services/UpdateService.ts";

const CheckUpdatesBody = Schema.Struct({
  clientBuildId: Schema.optionalKey(Schema.String),
});

const LocalApplyUpdatesBody = Schema.Struct({
  requestId: Schema.optionalKey(EnvironmentUpdateRequestId),
});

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
      return yield* badRequest.respond(
        readOptionalAndDecode(request, CheckUpdatesBody, {}).pipe(
          Effect.flatMap((body) =>
            updates.getOverview({
              refresh: true,
              ...(body.clientBuildId ? { clientBuildId: body.clientBuildId } : {}),
            }),
          ),
        ),
      );
    }

    if (method === "GET" && pathname === "/api/updates/auto-install") {
      const updates = yield* UpdateService.UpdateService;

      return Response.json(yield* updates.autoInstallStatus());
    }

    if (method === "POST" && pathname === "/api/updates/settings") {
      const updates = yield* UpdateService.UpdateService;

      return yield* badRequest.respond(
        readAndDecode(request, UpdateSettings).pipe(Effect.flatMap(updates.updateSettings)),
      );
    }

    if (method === "POST" && pathname === "/api/updates/local-apply") {
      const updates = yield* UpdateService.UpdateService;

      return yield* badRequest.respond(
        readOptionalAndDecode(request, LocalApplyUpdatesBody, {}).pipe(
          Effect.flatMap((body) =>
            updates.applyAll(
              body.requestId === undefined ? undefined : { requestId: body.requestId },
            ),
          ),
        ),
      );
    }

    if (method === "POST" && pathname === "/api/updates/web/apply") {
      const updates = yield* UpdateService.UpdateService;
      return yield* notFoundByMessage.respond(updates.applyWebUpdate());
    }

    const providerCheck = matchRoute(pathname, /^\/api\/updates\/providers\/([^/]+)\/check$/);
    if (method === "POST" && providerCheck !== null) {
      const updates = yield* UpdateService.UpdateService;
      const id = ProviderId.make(providerCheck[0]!);
      return yield* notFoundByMessage.respond(updates.checkProvider(id, { refresh: true }));
    }

    const providerApply = matchRoute(pathname, /^\/api\/updates\/providers\/([^/]+)\/apply$/);
    if (method === "POST" && providerApply !== null) {
      const updates = yield* UpdateService.UpdateService;
      const id = ProviderId.make(providerApply[0]!);
      return yield* notFoundByMessage.respond(updates.updateProvider(id));
    }

    return null;
  });

export const handleFleetUpdateApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<Response | null, never, FleetUpdateService.FleetUpdateService> =>
  Effect.gen(function* () {
    const method = request.method.toUpperCase();

    if (method === "GET" && url.pathname === "/api/updates/fleet") {
      const fleet = yield* FleetUpdateService.FleetUpdateService;
      return Response.json(yield* fleet.overview());
    }

    if (method === "POST" && url.pathname === "/api/updates/everywhere") {
      const fleet = yield* FleetUpdateService.FleetUpdateService;
      return Response.json(yield* fleet.updateEverywhere());
    }

    const environmentUpdate = /^\/api\/updates\/environments\/([^/]+)$/.exec(url.pathname);
    if (method === "POST" && environmentUpdate?.[1] !== undefined) {
      const fleet = yield* FleetUpdateService.FleetUpdateService;
      const id = Effect.try({
        try: () => decodeURIComponent(environmentUpdate[1]!),
        catch: () => new Error("Invalid environment ID. Use a URL-encoded ID."),
      }).pipe(
        Effect.flatMap((raw) =>
          raw === "local" ? Effect.succeed("local") : Schema.decodeUnknownEffect(CloudStateId)(raw),
        ),
        Effect.mapError(describeSchemaError),
      );

      return yield* badRequest.respond(
        id.pipe(Effect.flatMap((value) => fleet.updateEnvironment(value))),
      );
    }

    return null;
  });
