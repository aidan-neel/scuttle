import { ProjectId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { jsonError, matchRoute } from "./httpHelpers.ts";
import * as Sqlite from "./persistence/Sqlite.ts";
import * as RepoContextScanService from "./services/contextScan/RepoContextScanService.ts";
import * as ProjectService from "./services/ProjectService.ts";
import { readThreadById } from "./services/threadStore.ts";

const linkedEnvironmentError = (name: string): Response =>
  jsonError(
    `The checkout lives on ${name}, so it can't be scanned here. Scan it from that environment.`,
    400,
  );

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
      const project = yield* projects.get(ProjectId.make(projectRoute[0]!)).pipe(Effect.result);
      if (project._tag === "Failure") return jsonError(project.failure.message, 404);
      if (project.success.environment !== undefined) {
        return linkedEnvironmentError(project.success.environment.name);
      }
      return Response.json(yield* toResponse(project.success.path));
    }
    const { db } = yield* Sqlite.SqliteDatabase;
    const thread = readThreadById(db, ThreadId.make(threadRoute![0]!));
    if (thread === null) return jsonError("Thread was not found.", 404);
    if (thread.environment !== undefined) return linkedEnvironmentError(thread.environment.name);
    return Response.json(yield* toResponse(thread.cwd));
  });
