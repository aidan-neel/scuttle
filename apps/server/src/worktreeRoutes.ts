import {
  RemoveWorktreeInput,
  UpdateWorktreeSettingsInput,
  WorktreeHandoffInput,
} from "@scuttle/contracts";
import { ProjectId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { jsonError, matchRoute, readAndDecode, readOptionalAndDecode } from "./httpHelpers.ts";
import * as ThreadWorktreeService from "./services/ThreadWorktreeService.ts";
import * as WorktreeService from "./services/WorktreeService.ts";

const toErrorResponse = (error: { readonly message: string }): Response =>
  jsonError(
    error.message,
    error instanceof WorktreeService.WorktreeServiceError ? error.httpStatus : 400,
  );

const respond = <A, E extends { readonly message: string }, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.map((body) => Response.json(body)),
    Effect.catch((error) => Effect.succeed(toErrorResponse(error))),
  );

export const handleWorktreeApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<
  Response | null,
  never,
  WorktreeService.WorktreeService | ThreadWorktreeService.ThreadWorktreeService
> =>
  Effect.gen(function* () {
    const method = request.method.toUpperCase();
    const pathname = url.pathname;

    if (pathname === "/api/worktree-settings") {
      const worktrees = yield* WorktreeService.WorktreeService;
      if (method === "GET") return yield* respond(worktrees.getSettings());
      if (method === "PATCH") {
        return yield* respond(
          readAndDecode(request, UpdateWorktreeSettingsInput).pipe(
            Effect.flatMap((input) => worktrees.updateSettings(input)),
          ),
        );
      }
      return null;
    }

    const projectWorktrees = matchRoute(pathname, /^\/api\/projects\/([^/]+)\/worktrees$/);
    if (projectWorktrees !== null) {
      const worktrees = yield* WorktreeService.WorktreeService;
      const projectId = ProjectId.make(projectWorktrees[0]!);
      if (method === "GET") return yield* respond(worktrees.listProjectWorktrees(projectId));
      if (method === "DELETE") {
        return yield* readAndDecode(request, RemoveWorktreeInput).pipe(
          Effect.flatMap((input) => worktrees.removeProjectWorktree(projectId, input)),
          Effect.map(() => new Response(null, { status: 204 })),
          Effect.catch((error) => Effect.succeed(toErrorResponse(error))),
        );
      }
      return null;
    }

    const threadWorktree = matchRoute(pathname, /^\/api\/threads\/([^/]+)\/worktree$/);
    if (method === "GET" && threadWorktree !== null) {
      const service = yield* ThreadWorktreeService.ThreadWorktreeService;
      return yield* respond(service.status(ThreadId.make(threadWorktree[0]!)));
    }

    const handoff = matchRoute(pathname, /^\/api\/threads\/([^/]+)\/worktree\/handoff$/);
    if (method === "POST" && handoff !== null) {
      const service = yield* ThreadWorktreeService.ThreadWorktreeService;
      return yield* respond(
        readOptionalAndDecode(request, WorktreeHandoffInput, {}).pipe(
          Effect.flatMap((input) => service.handoff(ThreadId.make(handoff[0]!), input)),
        ),
      );
    }

    return null;
  });
