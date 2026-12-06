import {
  PairApproveRequest,
  strictParseOptions,
  SyncSettingsInput,
  UpdateCloudConfigInput,
  UpdateTelemetryInput,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { describeSchemaError, jsonError, makeResponders, matchRoute } from "../httpHelpers.ts";
import { CloudRequestError, CloudSignedOutError, CloudUnavailableError } from "./cloudErrors.ts";
import { CloudSyncService } from "./CloudSyncService.ts";

const cloudResponders = makeResponders((error) => {
  if (error instanceof CloudSignedOutError) return jsonError(error.message, 401);
  if (error instanceof CloudUnavailableError) return jsonError(error.message, 503);
  if (error instanceof CloudRequestError) {
    return jsonError(error.message, error.status >= 400 && error.status < 600 ? error.status : 502);
  }

  return jsonError(error.message, 400);
});

/** Unlike `readAndDecode`, an unknown key fails the request instead of being stripped. */
const readStrict = <A>(request: Request, schema: Schema.Decoder<A>) =>
  Effect.gen(function* () {
    const raw: unknown = yield* Effect.tryPromise({
      try: () => request.json(),
      catch: () => new Error("Request body must be valid JSON."),
    });

    return yield* Schema.decodeUnknownEffect(schema)(raw, strictParseOptions).pipe(
      Effect.mapError(describeSchemaError),
    );
  });

export const handleCloudApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<Response | null, never, CloudSyncService> =>
  Effect.gen(function* () {
    const { pathname } = url;
    if (!pathname.startsWith("/api/cloud/")) return null;

    const method = request.method.toUpperCase();
    const cloud = yield* CloudSyncService;

    if (method === "GET" && pathname === "/api/cloud/status") {
      return Response.json(yield* cloud.status());
    }
    if (method === "PUT" && pathname === "/api/cloud/config") {
      return yield* cloudResponders.respond(
        readStrict(request, UpdateCloudConfigInput).pipe(
          Effect.flatMap((body) => cloud.setCloudUrl(body.cloudUrl)),
        ),
      );
    }
    if (method === "PUT" && pathname === "/api/cloud/telemetry") {
      return yield* cloudResponders.respond(
        readStrict(request, UpdateTelemetryInput).pipe(
          Effect.flatMap((body) => cloud.setTelemetryEnabled(body.enabled)),
        ),
      );
    }
    if (method === "POST" && pathname === "/api/cloud/signin/start") {
      return yield* cloudResponders.respond(cloud.startSignIn());
    }
    if (method === "POST" && pathname === "/api/cloud/signin/poll") {
      return yield* cloudResponders.respond(cloud.pollSignIn());
    }
    if (method === "POST" && pathname === "/api/cloud/signout") {
      return yield* cloudResponders.respondEmpty(cloud.signOut());
    }
    if (method === "DELETE" && pathname === "/api/cloud/account") {
      return yield* cloudResponders.respondEmpty(cloud.deleteAccount());
    }
    if (method === "POST" && pathname === "/api/cloud/settings/sync") {
      return yield* cloudResponders.respond(
        readStrict(request, SyncSettingsInput).pipe(Effect.flatMap(cloud.syncSettings)),
      );
    }
    if (method === "GET" && pathname === "/api/cloud/environments") {
      return yield* cloudResponders.respond(cloud.listEnvironments());
    }
    if (method === "POST" && pathname === "/api/cloud/pair/approve") {
      return yield* cloudResponders.respond(
        readStrict(request, PairApproveRequest).pipe(Effect.flatMap(cloud.approvePairing)),
      );
    }

    const environment = matchRoute(pathname, /^\/api\/cloud\/environments\/([^/]+)$/);
    if (method === "DELETE" && environment !== null) {
      return yield* cloudResponders.respondEmpty(cloud.removeEnvironment(environment[0]!));
    }

    return null;
  });
