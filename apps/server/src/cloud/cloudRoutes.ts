import {
  AddCloudProjectRequest,
  ChangePasswordInput,
  InstallCloudProjectRequest,
  PairApproveRequest,
  PasswordSignInInput,
  strictParseOptions,
  SyncSettingsInput,
  UpdateProfileInput,
  UpdateSettingsSyncInput,
  UpdateTelemetryInput,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { describeSchemaError, jsonError, makeResponders, matchRoute } from "../httpHelpers.ts";
import { isAllowedLocalOrigin } from "../httpResponse.ts";
import { CloudRequestError, CloudSignedOutError, CloudUnavailableError } from "./cloudErrors.ts";
import { CloudProjectsService } from "./CloudProjectsService.ts";
import { CloudSyncService } from "./CloudSyncService.ts";

const cloudResponders = makeResponders((error) => {
  if (error instanceof CloudSignedOutError) return jsonError(error.message, 401);
  if (error instanceof CloudUnavailableError) return jsonError(error.message, 503);
  if (error instanceof CloudRequestError) {
    return jsonError(error.message, error.status >= 400 && error.status < 600 ? error.status : 502);
  }

  return jsonError(error.message, 400);
});

/** A browser page on another site may send no-preflight requests here; only Scuttle's own pages may. */
const originHost = (origin: string): string | null => {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
};

// Host, not origin: behind a TLS-terminating proxy the page is https while the server sees http.
const isTrustedOrigin = (origin: string | null, url: URL) =>
  origin === null || isAllowedLocalOrigin(origin) || originHost(origin) === url.host;

const isJsonContentType = (header: string | null) =>
  header?.split(";")[0]?.trim().toLowerCase() === "application/json";

/** Unlike `readAndDecode`, an unknown key fails the request instead of being stripped. */
const readStrict = <A>(request: Request, schema: Schema.Decoder<A>) =>
  Effect.gen(function* () {
    if (!isJsonContentType(request.headers.get("content-type"))) {
      return yield* Effect.fail(
        new CloudRequestError({
          status: 415,
          detail: "Send the request body as JSON with Content-Type: application/json.",
        }),
      );
    }

    const raw: unknown = yield* Effect.tryPromise({
      try: () => request.json(),
      catch: () => new Error("Request body must be valid JSON."),
    });

    return yield* Schema.decodeUnknownEffect(schema)(raw, strictParseOptions).pipe(
      Effect.mapError(describeSchemaError),
    );
  });

const handleCloudProjectsRequest = (request: Request, method: string, pathname: string) =>
  Effect.gen(function* () {
    const projects = yield* CloudProjectsService;

    if (method === "GET" && pathname === "/api/cloud/projects") {
      return yield* cloudResponders.respond(projects.list());
    }
    if (method === "POST" && pathname === "/api/cloud/projects/sync") {
      return yield* cloudResponders.respond(projects.sync());
    }
    if (method === "POST" && pathname === "/api/cloud/projects") {
      return yield* cloudResponders.respond(
        readStrict(request, AddCloudProjectRequest).pipe(Effect.flatMap(projects.add)),
      );
    }

    const install = matchRoute(pathname, /^\/api\/cloud\/projects\/([^/]+)\/install$/);
    if (method === "POST" && install !== null) {
      return yield* cloudResponders.respond(
        readStrict(request, InstallCloudProjectRequest).pipe(
          Effect.flatMap((body) => projects.install(install[0]!, body)),
        ),
      );
    }

    const project = matchRoute(pathname, /^\/api\/cloud\/projects\/([^/]+)$/);
    if (method === "DELETE" && project !== null) {
      return yield* cloudResponders.respondEmpty(projects.remove(project[0]!));
    }

    return null;
  });

export const handleCloudApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<Response | null, never, CloudSyncService | CloudProjectsService> =>
  Effect.gen(function* () {
    const { pathname } = url;
    if (!pathname.startsWith("/api/cloud/")) return null;
    if (!isTrustedOrigin(request.headers.get("origin"), url)) {
      return jsonError("Scuttle Connect settings only accept requests from Scuttle itself.", 403);
    }

    const method = request.method.toUpperCase();
    const cloud = yield* CloudSyncService;

    if (method === "GET" && pathname === "/api/cloud/status") {
      return Response.json(yield* cloud.status());
    }
    if (method === "PUT" && pathname === "/api/cloud/sync") {
      return yield* cloudResponders.respond(
        readStrict(request, UpdateSettingsSyncInput).pipe(
          Effect.flatMap((body) => cloud.setSettingsSyncEnabled(body.enabled)),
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
    if (method === "POST" && pathname === "/api/cloud/signin/password") {
      return yield* cloudResponders.respond(
        readStrict(request, PasswordSignInInput).pipe(Effect.flatMap(cloud.signInWithPassword)),
      );
    }
    if (method === "POST" && pathname === "/api/cloud/signin/poll") {
      return yield* cloudResponders.respond(cloud.pollSignIn());
    }
    if (method === "PATCH" && pathname === "/api/cloud/profile") {
      return yield* cloudResponders.respond(
        readStrict(request, UpdateProfileInput).pipe(Effect.flatMap(cloud.updateProfile)),
      );
    }
    if (method === "POST" && pathname === "/api/cloud/password/change") {
      return yield* cloudResponders.respond(
        readStrict(request, ChangePasswordInput).pipe(Effect.flatMap(cloud.changePassword)),
      );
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

    const projectResponse = yield* handleCloudProjectsRequest(request, method, pathname);
    if (projectResponse !== null) return projectResponse;

    const environment = matchRoute(pathname, /^\/api\/cloud\/environments\/([^/]+)$/);
    if (method === "DELETE" && environment !== null) {
      return yield* cloudResponders.respondEmpty(cloud.removeEnvironment(environment[0]!));
    }

    return null;
  });
