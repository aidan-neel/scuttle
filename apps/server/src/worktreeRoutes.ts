import {
  CleanupWorktreesInput,
  ImportConductorInput,
  RemoveWorktreeInput,
  UpdateWorktreeSettingsInput,
  WorktreeHandoffInput,
} from "@scuttle/contracts";
import { ProjectId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import {
  jsonError,
  makeResponders,
  matchRoute,
  readAndDecode,
  readOptionalAndDecode,
} from "./httpHelpers.ts";
import * as ThreadWorktreeService from "./services/ThreadWorktreeService.ts";
import * as WorktreeService from "./services/WorktreeService.ts";

const toErrorResponse = (error: { readonly message: string }): Response =>
  jsonError(
    error.message,
    error instanceof WorktreeService.WorktreeServiceError ? error.httpStatus : 400,
  );

const { respond, respondEmpty } = makeResponders(toErrorResponse);

const handleFleetRequest = Effect.fn("worktreeRoutes.handleFleetRequest")(function* (
  request: Request,
  method: string,
  projectId: ProjectId,
  action: string,
) {
  const worktrees = yield* WorktreeService.WorktreeService;
  switch (`${method} ${action}`) {
    case "GET worktrees/slots":
      return yield* respond(worktrees.projectSlots(projectId));
    case "GET worktrees/disk-usage":
      return yield* respond(worktrees.diskUsage(projectId));
    case "GET worktrees/stale":
      return yield* respond(worktrees.staleWorktrees(projectId));
    case "GET worktrees/overlaps":
      return yield* respond(worktrees.overlaps(projectId));
    case "POST worktrees/cleanup":
      return yield* respond(
        readOptionalAndDecode(request, CleanupWorktreesInput, {}).pipe(
          Effect.flatMap((input) => worktrees.cleanupWorktrees(projectId, input)),
        ),
      );
    case "GET worktree-config":
      return yield* respond(worktrees.projectConfig(projectId));
    case "POST worktree-config/import":
      return yield* respond(
        readOptionalAndDecode(request, ImportConductorInput, {}).pipe(
          Effect.flatMap((input) => worktrees.importConductor(projectId, input)),
        ),
      );
    default:
      return null;
  }
});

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
        return yield* respondEmpty(
          readAndDecode(request, RemoveWorktreeInput).pipe(
            Effect.flatMap((input) => worktrees.removeProjectWorktree(projectId, input)),
          ),
        );
      }
      return null;
    }

    const fleet = matchRoute(
      pathname,
      /^\/api\/projects\/([^/]+)\/(worktrees\/[a-z-]+|worktree-config(?:\/import)?)$/,
    );
    if (fleet !== null) {
      const [id, action] = fleet;
      return yield* handleFleetRequest(request, method, ProjectId.make(id!), action!);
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
