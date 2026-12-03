import { CreateScheduledTaskInput, UpdateScheduledTaskInput } from "@scuttle/contracts";
import { ProjectId, ScheduledTaskId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { jsonError, matchRoute, notFoundByMessage, readAndDecode } from "./httpHelpers.ts";
import * as ScheduledTaskService from "./services/ScheduledTaskService.ts";

const { respond, respondEmpty } = notFoundByMessage;

export const handleScheduleApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<Response | null, never, ScheduledTaskService.ScheduledTaskService> =>
  Effect.gen(function* () {
    const pathname = url.pathname;
    if (pathname !== "/api/schedules" && !pathname.startsWith("/api/schedules/")) {
      return null;
    }

    const method = request.method.toUpperCase();
    const service = yield* ScheduledTaskService.ScheduledTaskService;

    if (method === "GET" && pathname === "/api/schedules") {
      const projectIdParam = url.searchParams.get("projectId");
      const projectId =
        projectIdParam && projectIdParam.trim().length > 0
          ? ProjectId.make(projectIdParam.trim())
          : undefined;
      return yield* respond(service.list(projectId));
    }

    if (method === "POST" && pathname === "/api/schedules") {
      return yield* respond(
        readAndDecode(request, CreateScheduledTaskInput).pipe(Effect.flatMap(service.create)),
        201,
      );
    }

    const scheduleRun = matchRoute(pathname, /^\/api\/schedules\/([^/]+)\/run$/);
    if (method === "POST" && scheduleRun !== null) {
      return yield* respond(service.runNow(ScheduledTaskId.make(scheduleRun[0]!)));
    }

    const scheduleRuns = matchRoute(pathname, /^\/api\/schedules\/([^/]+)\/runs$/);
    if (method === "GET" && scheduleRuns !== null) {
      const limitParam = url.searchParams.get("limit");
      let limit: number | undefined;
      if (limitParam !== null && limitParam.trim().length > 0) {
        const parsed = Number(limitParam);
        if (!Number.isInteger(parsed) || parsed < 1) {
          return jsonError("Query parameter 'limit' must be a positive integer.", 400);
        }
        limit = parsed;
      }
      return yield* respond(service.listRuns(ScheduledTaskId.make(scheduleRuns[0]!), limit));
    }

    const scheduleById = matchRoute(pathname, /^\/api\/schedules\/([^/]+)$/);
    if (scheduleById !== null) {
      const taskId = ScheduledTaskId.make(scheduleById[0]!);
      if (method === "GET") {
        return yield* respond(service.get(taskId));
      }
      if (method === "PATCH") {
        return yield* respond(
          readAndDecode(request, UpdateScheduledTaskInput).pipe(
            Effect.flatMap((input) => service.update(taskId, input)),
          ),
        );
      }
      if (method === "DELETE") {
        return yield* respondEmpty(service.remove(taskId));
      }
    }

    return null;
  });
