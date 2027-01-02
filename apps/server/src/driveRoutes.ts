import { DriveScope, WriteDriveFileRequest, RestoreDriveRevisionRequest } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { badRequest, matchRoute, readAndDecode, jsonError } from "./httpHelpers.ts";
import { EventBus } from "./services/EventBus.ts";
import { DriveService } from "./services/drive/DriveService.ts";

const Write = Schema.Struct({
  ...WriteDriveFileRequest.fields,
  commitMessage: Schema.optionalKey(Schema.String),
});
export const handleDriveApiRequest = (request: Request, url: URL) =>
  Effect.gen(function* () {
    const { method } = request;
    const digest = matchRoute(url.pathname, /^\/api\/threads\/([^/]+)\/digest$/);
    if (digest && method === "GET")
      return yield* badRequest.respond((yield* DriveService).readDigest(digest[0]!));
    const match = matchRoute(
      url.pathname,
      /^\/api\/drive\/([^/]+)\/([^/]+)\/(entries|file|revision-file|revisions|restore)$/,
    );
    if (!match) return null;
    const [scope, id, action] = match;
    if (!Schema.is(DriveScope)(scope) || !id) return jsonError("Invalid Drive scope.", 400);
    const drive = yield* DriveService;
    const path = url.searchParams.get("path");
    const changed = (path?: string) =>
      Effect.flatMap(EventBus, (bus) =>
        bus.publish({ kind: "drive.changed", scope, scopeId: id, ...(path ? { path } : {}) }),
      );
    switch (method + " " + action) {
      case "GET entries":
        if (url.searchParams.get("recursive") === "1")
          return yield* badRequest.respond(
            drive.listEntries(scope, id, undefined, true).pipe(Effect.map((tree) => ({ tree }))),
          );
        return yield* badRequest.respond(
          drive.listEntries(scope, id, url.searchParams.get("subPath") || undefined),
        );
      case "GET revisions":
        return yield* badRequest.respond(drive.listRevisions(scope, id));
      case "GET revision-file": {
        const revisionId = url.searchParams.get("revisionId");
        return path && revisionId
          ? yield* badRequest.respond(drive.readFileAtRevision(scope, id, revisionId, path))
          : jsonError("Missing revisionId or path.", 400);
      }
      case "GET file":
        return path
          ? yield* badRequest.respond(drive.readFile(scope, id, path))
          : jsonError("Missing path.", 400);
      case "DELETE file":
        return path
          ? yield* badRequest.respondEmpty(
              drive.deleteFile(scope, id, path).pipe(Effect.tap(() => changed(path))),
            )
          : jsonError("Missing path.", 400);
      case "PUT file":
        return yield* badRequest.respond(
          readAndDecode(request, Write).pipe(
            Effect.flatMap((a) =>
              drive
                .writeFile(scope, id, a.path, a.content, a.commitMessage ?? a.message)
                .pipe(Effect.tap(() => changed(a.path))),
            ),
          ),
        );
      case "POST restore":
        return yield* badRequest.respond(
          readAndDecode(request, RestoreDriveRevisionRequest).pipe(
            Effect.flatMap((a) =>
              drive
                .restoreRevision(scope, id, a.revisionId, a.path)
                .pipe(Effect.tap(() => changed(a.path))),
            ),
          ),
        );
      default:
        return null;
    }
  });
