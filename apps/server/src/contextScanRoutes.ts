import { ProjectId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { jsonError, makeResponders, matchRoute } from "./httpHelpers.ts";
import * as Sqlite from "./persistence/Sqlite.ts";
import * as RepoContextScanService from "./services/contextScan/RepoContextScanService.ts";
import * as ProjectService from "./services/ProjectService.ts";
import { readThreadById } from "./services/threadStore.ts";

const { respond } = makeResponders((error) => jsonError(error.message, 404));

export const handleContextScanApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<
  Response | null,
  never,
  | RepoContextScanService.RepoContextScanService
  | ProjectService.ProjectService
  | Sqlite.SqliteDatabase
> =>
  Effect.gen(function* () {
    if (request.method.toUpperCase() !== "GET") return null;
    const projectRoute = matchRoute(url.pathname, /^\/api\/projects\/([^/]+)\/context-scan$/);
    const threadRoute = matchRoute(url.pathname, /^\/api\/threads\/([^/]+)\/context-scan$/);
    if (projectRoute === null && threadRoute === null) return null;
    const scanner = yield* RepoContextScanService.RepoContextScanService;
    const force = url.searchParams.get("refresh") === "1";
    const toResponse = (cwd: string) =>
      scanner.scan(cwd, { force }).pipe(Effect.map((snapshot) => snapshot.scan));

    if (projectRoute !== null) {
      const projects = yield* ProjectService.ProjectService;
      return yield* respond(
        projects
          .get(ProjectId.make(projectRoute[0]!))
          .pipe(Effect.flatMap((project) => toResponse(project.path))),
      );
    }
    const { db } = yield* Sqlite.SqliteDatabase;
    const thread = readThreadById(db, ThreadId.make(threadRoute![0]!));
    if (thread === null) return jsonError("Thread was not found.", 404);
    return Response.json(yield* toResponse(thread.cwd));
  });
