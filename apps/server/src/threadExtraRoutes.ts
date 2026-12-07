import {
  EditQueuedTurnInput,
  ModelPerfQueryInput,
  OrganizeThreadInput,
  PerformanceSettings,
  RateModelRunInput,
  RewindThreadInput,
} from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  badRequest,
  jsonError,
  matchRoute,
  notFoundByMessage,
  notFoundOrBadRequest,
  readAndDecode,
} from "./httpHelpers.ts";
import * as ModelPerformanceService from "./services/ModelPerformanceService.ts";
import * as ThreadService from "./services/ThreadService.ts";
import * as ThreadTriage from "./services/threadTriage.ts";

const decodePerfQuery = Schema.decodeUnknownOption(ModelPerfQueryInput);
const decodeCheckpointOrdinal = Schema.decodeUnknownOption(
  Schema.FiniteFromString.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0)),
);

export const handleThreadExtraApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<
  Response | null,
  never,
  | ThreadService.ThreadService
  | ThreadTriage.ThreadTriage
  | ModelPerformanceService.ModelPerformanceService
> =>
  Effect.gen(function* () {
    const method = request.method.toUpperCase();
    const pathname = url.pathname;

    const threadOrganize = matchRoute(pathname, /^\/api\/threads\/([^/]+)\/organize$/);
    if (method === "POST" && threadOrganize !== null) {
      const triage = yield* ThreadTriage.ThreadTriage;
      const id = ThreadId.make(threadOrganize[0]!);
      return yield* notFoundByMessage.respond(
        readAndDecode(request, OrganizeThreadInput).pipe(
          Effect.flatMap((input) => triage.organize(id, input)),
        ),
      );
    }

    const threadRewind = matchRoute(pathname, /^\/api\/threads\/([^/]+)\/rewind$/);
    if (method === "POST" && threadRewind !== null) {
      const threads = yield* ThreadService.ThreadService;
      const id = ThreadId.make(threadRewind[0]!);
      return yield* notFoundByMessage.respond(
        readAndDecode(request, RewindThreadInput).pipe(
          Effect.flatMap((input) => threads.rewindThread(id, input)),
        ),
      );
    }

    const threadRewindPreflight = matchRoute(
      pathname,
      /^\/api\/threads\/([^/]+)\/rewind-preflight$/,
    );
    if (method === "GET" && threadRewindPreflight !== null) {
      const threads = yield* ThreadService.ThreadService;
      const rawOrdinal = url.searchParams.get("checkpointOrdinal") || undefined;
      const ordinal = rawOrdinal === undefined ? undefined : decodeCheckpointOrdinal(rawOrdinal);
      if (ordinal?._tag === "None") {
        return jsonError("checkpointOrdinal must be a non-negative integer.", 400);
      }
      return yield* notFoundByMessage.respond(
        threads.rewindPreflight(ThreadId.make(threadRewindPreflight[0]!), ordinal?.value),
      );
    }

    const threadQueueRoot = matchRoute(pathname, /^\/api\/threads\/([^/]+)\/queue$/);
    if (method === "GET" && threadQueueRoot !== null) {
      const threads = yield* ThreadService.ThreadService;
      return yield* notFoundByMessage.respond(
        threads.listQueuedTurns(ThreadId.make(threadQueueRoot[0]!)),
      );
    }

    const threadQueuePromote = matchRoute(
      pathname,
      /^\/api\/threads\/([^/]+)\/queue\/([^/]+)\/promote$/,
    );
    if (method === "POST" && threadQueuePromote !== null) {
      const threads = yield* ThreadService.ThreadService;
      const id = ThreadId.make(threadQueuePromote[0]!);
      const queuedId = threadQueuePromote[1]!;
      return yield* threads.promoteQueuedTurn(id, queuedId).pipe(
        Effect.map((res) =>
          res.kind === "queued"
            ? Response.json({ kind: "queued", disposition: "queued", queuedTurn: res.queuedTurn })
            : Response.json({
                ...res.turn,
                kind: res.kind,
                disposition: res.kind,
                turn: res.turn,
              }),
        ),
        Effect.catch((err) => Effect.succeed(notFoundOrBadRequest(err))),
      );
    }

    const threadQueueItem = matchRoute(pathname, /^\/api\/threads\/([^/]+)\/queue\/([^/]+)$/);
    if (threadQueueItem !== null) {
      const threads = yield* ThreadService.ThreadService;
      const id = ThreadId.make(threadQueueItem[0]!);
      const queuedId = threadQueueItem[1]!;
      if (method === "PATCH") {
        return yield* notFoundByMessage.respond(
          readAndDecode(request, EditQueuedTurnInput).pipe(
            Effect.flatMap((input) => threads.editQueuedTurn(id, queuedId, input)),
          ),
        );
      }
      if (method === "DELETE") {
        return yield* notFoundByMessage.respondEmpty(threads.cancelQueuedTurn(id, queuedId));
      }
    }

    const threadViz = matchRoute(pathname, /^\/api\/threads\/([^/]+)\/visualizations$/);
    if (method === "GET" && threadViz !== null) {
      const threads = yield* ThreadService.ThreadService;
      return yield* notFoundByMessage.respond(
        threads.listVisualizations(ThreadId.make(threadViz[0]!)),
      );
    }

    if (pathname === "/api/performance/settings") {
      const perf = yield* ModelPerformanceService.ModelPerformanceService;
      if (method === "GET") {
        return Response.json(yield* perf.getSettings());
      }
      if (method === "PUT" || method === "PATCH") {
        return yield* badRequest.respond(
          readAndDecode(request, PerformanceSettings).pipe(
            Effect.flatMap((input) => perf.setTrackingEnabled(input.trackingEnabled)),
          ),
        );
      }
    }

    if (method === "GET" && pathname === "/api/performance") {
      const perf = yield* ModelPerformanceService.ModelPerformanceService;
      const daysRaw = url.searchParams.get("days");
      const limitRaw = url.searchParams.get("limit");
      const rawQuery = {
        ...(url.searchParams.get("model") ? { model: url.searchParams.get("model")! } : {}),
        ...(url.searchParams.get("providerId")
          ? { providerId: url.searchParams.get("providerId")! }
          : {}),
        ...(url.searchParams.get("category")
          ? { category: url.searchParams.get("category")! }
          : {}),
        ...(daysRaw !== null && Number.isFinite(Number(daysRaw)) ? { days: Number(daysRaw) } : {}),
        ...(limitRaw !== null && Number.isFinite(Number(limitRaw))
          ? { limit: Number(limitRaw) }
          : {}),
      };
      const queryOpt = decodePerfQuery(rawQuery);
      if (queryOpt._tag === "None") {
        return jsonError("Invalid performance query parameters.", 400);
      }
      return yield* badRequest.respond(perf.querySummary(queryOpt.value));
    }

    if (method === "POST" && pathname === "/api/performance/rate") {
      const perf = yield* ModelPerformanceService.ModelPerformanceService;
      return yield* readAndDecode(request, RateModelRunInput).pipe(
        Effect.flatMap((input) => perf.rateRun(input)),
        Effect.map((run) => Response.json(run)),
        Effect.catch((err) =>
          Effect.succeed(
            jsonError(
              err.message,
              err instanceof ModelPerformanceService.ModelPerformanceServiceError &&
                err.reason === "not-found"
                ? 404
                : 400,
            ),
          ),
        ),
      );
    }

    const perfRunById = matchRoute(pathname, /^\/api\/performance\/runs\/([^/]+)$/);
    if (method === "DELETE" && perfRunById !== null) {
      const perf = yield* ModelPerformanceService.ModelPerformanceService;
      return yield* perf.deleteRun(perfRunById[0]!).pipe(
        Effect.map((deleted) =>
          deleted
            ? new Response(null, { status: 204 })
            : jsonError("Performance run not found.", 404),
        ),
        Effect.catch((err) => Effect.succeed(jsonError(err.message, 400))),
      );
    }

    return null;
  });
