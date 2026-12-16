import { HandoffImportInput, HandoffQueuedMessage } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { environmentResponses } from "./environmentRoutes.ts";
import { jsonError, matchRoute, readAndDecode } from "./httpHelpers.ts";
import { ThreadService } from "./services/ThreadService.ts";

const Complete = Schema.Struct({ queued: Schema.Array(HandoffQueuedMessage) });
const { respond, respondEmpty } = environmentResponses;

export const handleHandoffApiRequest = (request: Request, url: URL) =>
  Effect.gen(function* () {
    if (request.method !== "POST") return null;
    const match = matchRoute(
      url.pathname,
      /^\/api\/threads\/([^/]+)\/handoff-(export|complete|abort)$/,
    );
    if (!match && url.pathname !== "/api/threads/handoff-import") return null;

    const { localThreadHost } = yield* ThreadService;
    if (!localThreadHost) return jsonError("Thread handoffs are unavailable on this server.", 503);
    if (!match) {
      return yield* respond(
        readAndDecode(request, HandoffImportInput).pipe(
          Effect.flatMap(localThreadHost.importThread),
        ),
      );
    }

    const id = ThreadId.make(match[0]!);
    if (match[1] === "export") return yield* respond(localThreadHost.exportThread(id));
    if (match[1] === "abort") return yield* respondEmpty(localThreadHost.abortImport(id));

    return yield* respondEmpty(
      readAndDecode(request, Complete).pipe(
        Effect.flatMap(({ queued }) => localThreadHost.completeImport(id, queued)),
      ),
    );
  });
