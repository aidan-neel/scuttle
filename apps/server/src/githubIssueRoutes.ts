import { AcceptGithubVersionInput, SetGithubSyncInput } from "@scuttle/contracts";
import { AgentId, AgentIssueId, ProjectId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { jsonError, matchRoute, readAndDecode, readOptionalAndDecode } from "./httpHelpers.ts";
import * as GithubIssueSyncService from "./services/GithubIssueSyncService.ts";

const toErrorResponse = (error: { readonly message: string }): Response =>
  jsonError(
    error.message,
    error instanceof GithubIssueSyncService.GithubSyncError && error.reason === "not-found"
      ? 404
      : 400,
  );

const respond = <A, E extends { readonly message: string }, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.map((body) => Response.json(body)),
    Effect.catch((error) => Effect.succeed(toErrorResponse(error))),
  );

export const handleGithubIssueApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<Response | null, never, GithubIssueSyncService.GithubIssueSyncService> =>
  Effect.gen(function* () {
    const method = request.method.toUpperCase();
    const pathname = url.pathname;
    const accept = matchRoute(
      pathname,
      /^\/api\/agents\/([^/]+)\/issues\/([^/]+)\/github\/accept$/,
    );
    const projectSync = matchRoute(pathname, /^\/api\/projects\/([^/]+)\/github-issues\/sync$/);
    if (pathname !== "/api/github-issues/sync" && accept === null && projectSync === null)
      return null;

    const service = yield* GithubIssueSyncService.GithubIssueSyncService;

    if (pathname === "/api/github-issues/sync") {
      return method === "GET" ? yield* respond(service.list()) : null;
    }
    if (accept !== null && method === "POST") {
      const agentId = AgentId.make(accept[0]!);
      const issueId = AgentIssueId.make(accept[1]!);
      return yield* respond(
        readOptionalAndDecode(request, AcceptGithubVersionInput, {}).pipe(
          Effect.mapError(
            (error) =>
              new GithubIssueSyncService.GithubSyncError({
                reason: "invalid",
                detail: error.message,
              }),
          ),
          Effect.flatMap((input) => service.acceptGithubVersion(agentId, issueId, input)),
        ),
      );
    }
    if (projectSync !== null) {
      const projectId = ProjectId.make(projectSync[0]!);
      if (method === "GET") return yield* respond(service.get(projectId));
      if (method === "POST") return yield* respond(service.syncNow(projectId));
      if (method === "PATCH") {
        return yield* respond(
          readAndDecode(request, SetGithubSyncInput).pipe(
            Effect.mapError(
              (error) =>
                new GithubIssueSyncService.GithubSyncError({
                  reason: "invalid",
                  detail: error.message,
                }),
            ),
            Effect.flatMap((input) => service.setEnabled(projectId, input.enabled)),
          ),
        );
      }
    }
    return null;
  });
