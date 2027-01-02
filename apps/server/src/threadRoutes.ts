import {
  CompactThreadInput,
  CreateThreadInput,
  RenameThreadInput,
  RespondApprovalInput,
  SendTurnInput,
  SettleThreadInput,
  UpdateThreadInput,
} from "@scuttle/contracts";
import { ApprovalId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import {
  badRequest,
  jsonError,
  matchRoute,
  notFound,
  readAndDecode,
  readOptionalAndDecode,
  sendTurnResultBody,
} from "./httpHelpers.ts";
import { wantsGzipJsonResponse } from "./httpResponse.ts";
import { cachedJsonResponse, ResponseCache } from "./responseCache.ts";
import * as ThreadService from "./services/ThreadService.ts";

export const handleThreadApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<Response | null, never, ThreadService.ThreadService | ResponseCache> =>
  Effect.gen(function* () {
    const method = request.method.toUpperCase();
    const pathname = url.pathname;

    if (method === "POST" && pathname === "/api/threads") {
      const threadService = yield* ThreadService.ThreadService;
      return yield* badRequest.respond(
        readAndDecode(request, CreateThreadInput).pipe(
          Effect.flatMap((input) => threadService.create(input)),
        ),
        201,
      );
    }

    const threadApproval = matchRoute(pathname, /^\/api\/threads\/([^/]+)\/approvals\/([^/]+)$/);
    if (method === "POST" && threadApproval !== null) {
      const threadService = yield* ThreadService.ThreadService;
      return yield* badRequest.respondEmpty(
        readAndDecode(request, RespondApprovalInput).pipe(
          Effect.flatMap((input) =>
            threadService.respondApproval(
              ThreadId.make(threadApproval[0]!),
              ApprovalId.make(threadApproval[1]!),
              input,
            ),
          ),
        ),
      );
    }

    const threadTurns = matchRoute(pathname, /^\/api\/threads\/([^/]+)\/turns$/);
    if (method === "POST" && threadTurns !== null) {
      const threadService = yield* ThreadService.ThreadService;
      return yield* readAndDecode(request, SendTurnInput).pipe(
        Effect.flatMap((input) =>
          threadService.dispatchTurn(ThreadId.make(threadTurns[0]!), input),
        ),
        Effect.map((outcome) => Response.json(sendTurnResultBody(outcome), { status: 201 })),
        Effect.catch((err) => Effect.succeed(jsonError(err.message, 400))),
      );
    }

    const threadSettle = matchRoute(pathname, /^\/api\/threads\/([^/]+)\/settle$/);
    if (method === "POST" && threadSettle !== null) {
      const threadService = yield* ThreadService.ThreadService;
      return yield* badRequest.respond(
        readAndDecode(request, SettleThreadInput).pipe(
          Effect.flatMap((input) =>
            threadService.settle(ThreadId.make(threadSettle[0]!), input.settled),
          ),
        ),
      );
    }

    const threadRename = matchRoute(pathname, /^\/api\/threads\/([^/]+)\/rename$/);
    if (method === "POST" && threadRename !== null) {
      const threadService = yield* ThreadService.ThreadService;
      return yield* badRequest.respond(
        readAndDecode(request, RenameThreadInput).pipe(
          Effect.flatMap((input) =>
            threadService.rename(ThreadId.make(threadRename[0]!), input.title),
          ),
        ),
      );
    }

    const threadCompact = matchRoute(pathname, /^\/api\/threads\/([^/]+)\/compact$/);
    if (method === "POST" && threadCompact !== null) {
      const threadService = yield* ThreadService.ThreadService;
      return yield* badRequest.respond(
        readOptionalAndDecode(request, CompactThreadInput, {}).pipe(
          Effect.flatMap((input) => threadService.compact(ThreadId.make(threadCompact[0]!), input)),
        ),
      );
    }

    const threadClear = matchRoute(pathname, /^\/api\/threads\/([^/]+)\/clear$/);
    if (method === "POST" && threadClear !== null) {
      const threadService = yield* ThreadService.ThreadService;
      return yield* badRequest.respond(threadService.clear(ThreadId.make(threadClear[0]!)));
    }

    const threadById = matchRoute(pathname, /^\/api\/threads\/([^/]+)$/);
    if (threadById !== null) {
      const threadService = yield* ThreadService.ThreadService;
      const id = ThreadId.make(threadById[0]!);
      if (method === "GET") {
        const cache = yield* ResponseCache;
        return yield* cachedJsonResponse(
          cache,
          pathname,
          notFound.respond(threadService.getDetail(id)),
          { gzip: wantsGzipJsonResponse(request, url), live: { kind: "thread", threadId: id } },
        );
      }
      if (method === "PATCH") {
        return yield* badRequest.respond(
          readAndDecode(request, UpdateThreadInput).pipe(
            Effect.flatMap((input) => threadService.update(id, input)),
          ),
        );
      }
      if (method === "DELETE") {
        const discardWorktreeChanges = url.searchParams.get("discardWorktreeChanges") === "1";
        return yield* notFound.respondEmpty(threadService.remove(id, { discardWorktreeChanges }));
      }
    }

    return null;
  });
