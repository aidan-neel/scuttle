import {
  LinkPrInput,
  PrCiLogsInput,
  PrMergeInput,
  PrReadInput,
  PrSectionsInput,
  UnlinkPrInput,
  WatchPrInput,
} from "@scuttle/contracts";
import { PrWatchId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { jsonError, makeResponders, matchRoute, readAndDecode } from "./httpHelpers.ts";
import * as PrWatchService from "./services/PrWatchService.ts";

const ERROR_STATUS: Record<PrWatchService.PrWatchErrorReason, number> = {
  invalid: 400,
  "not-found": 404,
  conflict: 409,
  unavailable: 503,
  "command-failed": 502,
};

const toErrorResponse = (error: { readonly message: string }): Response =>
  jsonError(
    error.message,
    error instanceof PrWatchService.PrWatchError ? ERROR_STATUS[error.reason] : 400,
  );

const { respond, respondEmpty } = makeResponders(toErrorResponse);

export const handlePrWatchApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<Response | null, never, PrWatchService.PrWatchService> =>
  Effect.gen(function* () {
    const method = request.method.toUpperCase();
    const pathname = url.pathname;
    if (
      !pathname.startsWith("/api/pr-watches") &&
      !pathname.startsWith("/api/pr-links") &&
      !pathname.startsWith("/api/pull-requests/")
    ) {
      return null;
    }

    const service = yield* PrWatchService.PrWatchService;

    if (method === "GET" && pathname === "/api/pr-watches") {
      const rawThreadId = url.searchParams.get("threadId");
      const threadId =
        rawThreadId !== null && rawThreadId.length > 0 ? ThreadId.make(rawThreadId) : undefined;
      return yield* service.listWatches(threadId).pipe(Effect.map((list) => Response.json(list)));
    }

    if (method === "POST" && pathname === "/api/pr-watches") {
      return yield* respond(
        readAndDecode(request, WatchPrInput).pipe(Effect.flatMap((input) => service.watch(input))),
        201,
      );
    }

    const watchById = matchRoute(pathname, /^\/api\/pr-watches\/([^/]+)$/);
    if (method === "DELETE" && watchById !== null) {
      return yield* respondEmpty(service.unwatch(PrWatchId.make(watchById[0]!)));
    }

    const watchPoll = matchRoute(pathname, /^\/api\/pr-watches\/([^/]+)\/poll$/);
    if (method === "POST" && watchPoll !== null) {
      return yield* respond(service.pollOne(PrWatchId.make(watchPoll[0]!)));
    }

    if (method === "GET" && pathname === "/api/pr-links") {
      const rawThreadId = url.searchParams.get("threadId");
      const threadId =
        rawThreadId !== null && rawThreadId.length > 0 ? ThreadId.make(rawThreadId) : undefined;
      return yield* service.listLinks(threadId).pipe(Effect.map((list) => Response.json(list)));
    }

    if (method === "POST" && pathname === "/api/pr-links") {
      return yield* respond(
        readAndDecode(request, LinkPrInput).pipe(Effect.flatMap((input) => service.linkPr(input))),
        201,
      );
    }

    if (method === "POST" && pathname === "/api/pr-links/remove") {
      return yield* respond(
        readAndDecode(request, UnlinkPrInput).pipe(
          Effect.flatMap((input) => service.unlinkPr(input)),
          Effect.map((removedCount) => ({ removedCount })),
        ),
      );
    }

    if (method === "POST" && pathname === "/api/pull-requests/sections") {
      return yield* respond(
        readAndDecode(request, PrSectionsInput).pipe(
          Effect.flatMap((input) => service.readPrSections(input)),
        ),
      );
    }

    if (method === "POST" && pathname === "/api/pull-requests/merge") {
      return yield* respond(
        readAndDecode(request, PrMergeInput).pipe(
          Effect.flatMap((input) => service.mergePr(input)),
        ),
      );
    }

    if (method === "POST" && pathname === "/api/pull-requests/read") {
      return yield* respond(
        readAndDecode(request, PrReadInput).pipe(Effect.flatMap((input) => service.readPr(input))),
      );
    }

    if (method === "POST" && pathname === "/api/pull-requests/ci-logs") {
      return yield* respond(
        readAndDecode(request, PrCiLogsInput).pipe(
          Effect.flatMap((input) => service.getCiLogs(input)),
        ),
      );
    }

    if (method === "POST" && pathname === "/api/pull-requests/ci-rerun") {
      return yield* respond(
        readAndDecode(request, PrCiLogsInput).pipe(
          Effect.flatMap((input) => service.rerunCi(input)),
        ),
      );
    }

    return null;
  });
