import { MoveEnvironmentInput, QueueEnvironmentMoveInput } from "@scuttle/contracts";
import { AgentId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { jsonError, makeResponders, matchRoute, readAndDecode } from "./httpHelpers.ts";
import * as AgentService from "./services/AgentService.ts";
import { EnvironmentMoveError } from "./services/environment/threadEnvironmentMove.ts";
import * as ThreadService from "./services/ThreadService.ts";

const STATUS_BY_REASON = {
  "not-found": 404,
  conflict: 409,
  gone: 410,
  invalid: 400,
  unavailable: 503,
} as const;

export const environmentResponses = makeResponders((error) =>
  jsonError(
    error.message,
    error instanceof EnvironmentMoveError ? STATUS_BY_REASON[error.reason] : 400,
  ),
);

const { respond } = environmentResponses;

export const handleEnvironmentApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<Response | null, never, ThreadService.ThreadService | AgentService.AgentService> =>
  Effect.gen(function* () {
    const method = request.method.toUpperCase();
    const pendingMove = matchRoute(url.pathname, /^\/api\/threads\/([^/]+)\/environment-move$/);
    if (method === "GET" && pendingMove !== null) {
      const threads = yield* ThreadService.ThreadService;
      return yield* respond(threads.previewEnvironmentMove(ThreadId.make(pendingMove[0]!)));
    }
    if (method !== "POST") return null;

    const threadMove = matchRoute(url.pathname, /^\/api\/threads\/([^/]+)\/handoff-environment$/);
    if (threadMove !== null) {
      const threads = yield* ThreadService.ThreadService;
      const threadId = ThreadId.make(threadMove[0]!);
      return yield* respond(
        readAndDecode(request, MoveEnvironmentInput).pipe(
          Effect.flatMap((input) => threads.moveEnvironment(threadId, input)),
        ),
      );
    }

    if (pendingMove !== null) {
      const threads = yield* ThreadService.ThreadService;
      const threadId = ThreadId.make(pendingMove[0]!);
      return yield* respond(
        readAndDecode(request, QueueEnvironmentMoveInput).pipe(
          Effect.flatMap((input) => threads.queueEnvironmentMove(threadId, input)),
        ),
      );
    }

    const agentMove = matchRoute(url.pathname, /^\/api\/agents\/([^/]+)\/handoff-environment$/);
    if (agentMove !== null) {
      const agents = yield* AgentService.AgentService;
      const agentId = AgentId.make(agentMove[0]!);
      return yield* respond(
        readAndDecode(request, MoveEnvironmentInput).pipe(
          Effect.flatMap((input) => agents.moveEnvironment(agentId, input)),
        ),
      );
    }

    return null;
  });
