import { UpdateGlobalAgentContextInput } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { badRequest, matchRoute, readAndDecode } from "./httpHelpers.ts";
import * as Sqlite from "./persistence/Sqlite.ts";
import * as EventBus from "./services/EventBus.ts";
import {
  readGlobalAgentContext,
  writeGlobalAgentContext,
} from "./services/agent/globalAgentContextStore.ts";

export const handleGlobalContextApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<Response | null, never, Sqlite.SqliteDatabase | EventBus.EventBus> =>
  Effect.gen(function* () {
    const matched = matchRoute(url.pathname, /^\/api\/global-agent-context$/);
    if (matched === null) return null;
    const method = request.method.toUpperCase();
    if (method !== "GET" && method !== "PUT") return null;

    const { db } = yield* Sqlite.SqliteDatabase;
    if (method === "GET") return Response.json(readGlobalAgentContext(db));

    const eventBus = yield* EventBus.EventBus;
    return yield* badRequest.respond(
      readAndDecode(request, UpdateGlobalAgentContextInput).pipe(
        Effect.map((input) => {
          const context = writeGlobalAgentContext(db, input);
          eventBus.publishSync({ kind: "globalAgentContext.updated", context });
          return context;
        }),
      ),
    );
  });
