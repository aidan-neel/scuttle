import { DriveScope, WriteDriveFileRequest, RestoreDriveRevisionRequest } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { badRequest, matchRoute, readAndDecode, jsonError } from "./httpHelpers.ts";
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
      /^\/api\/drive\/([^/]+)\/([^/]+)\/(entries|file|revisions|restore)$/,
    );
    if (!match) return null;
    const [scope, id, action] = match;
    if (!Schema.is(DriveScope)(scope) || !id) return jsonError("Invalid Drive scope.", 400);
    const drive = yield* DriveService;
    const path = url.searchParams.get("path");
    switch (method + " " + action) {
      case "GET entries":
        return yield* badRequest.respond(
          drive.listEntries(scope, id, url.searchParams.get("subPath") || undefined),
        );
      case "GET revisions":
        return yield* badRequest.respond(drive.listRevisions(scope, id));
      case "GET file":
        return path
          ? yield* badRequest.respond(drive.readFile(scope, id, path))
          : jsonError("Missing path.", 400);
      case "DELETE file":
        return path
          ? yield* badRequest.respondEmpty(drive.deleteFile(scope, id, path))
          : jsonError("Missing path.", 400);
      case "PUT file":
        return yield* badRequest.respond(
          readAndDecode(request, Write).pipe(
            Effect.flatMap((a) =>
              drive.writeFile(scope, id, a.path, a.content, a.commitMessage ?? a.message),
            ),
          ),
        );
      case "POST restore":
        return yield* badRequest.respond(
          readAndDecode(request, RestoreDriveRevisionRequest).pipe(
            Effect.flatMap((a) => drive.restoreRevision(scope, id, a.revisionId, a.path)),
          ),
        );
      default:
        return null;
    }
  });
