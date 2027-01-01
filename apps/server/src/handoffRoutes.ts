import {
  HandoffBundle,
  applyWorkingTreeBundle,
  captureWorkingTreeBundle,
} from "./services/environment/gitBundleHandoff.ts";
import {
  HandoffAbortInput,
  HandoffCompleteInput,
  HandoffExportInput,
  HandoffImportInput,
  HandoffReleaseInput,
  LeadLinkPoll,
} from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { environmentResponses } from "./environmentRoutes.ts";
import { badRequest, matchRoute, readAndDecode } from "./httpHelpers.ts";
import { EnvironmentTransport } from "./services/environment/remote/EnvironmentTransport.ts";
import { LEAD_LINK_PATH } from "./services/environment/remote/leadLinkPaths.ts";
import { EnvironmentMoveError } from "./services/environment/threadEnvironmentMove.ts";
import { ThreadService } from "./services/ThreadService.ts";

const { respond, respondEmpty } = environmentResponses;

/** A machine on another version of the protocol gets a clear no before anything changes. */
const readHandoff = <A>(request: Request, schema: Schema.Decoder<A>) =>
  readAndDecode(request, schema).pipe(
    Effect.mapError(
      () =>
        new EnvironmentMoveError({
          reason: "invalid",
          detail:
            "Both machines need the same version of Scuttle to move an agent. Update the older one, then move again.",
        }),
    ),
  );

export const handleHandoffApiRequest = (request: Request, url: URL) =>
  Effect.gen(function* () {
    if (request.method !== "POST") return null;
    if (url.pathname === LEAD_LINK_PATH) {
      const { links } = yield* EnvironmentTransport;
      return yield* respond(
        readAndDecode(request, LeadLinkPoll).pipe(
          Effect.flatMap((poll) => Effect.promise(() => links.poll(poll, request.signal))),
          Effect.map((requests) => ({ requests })),
        ),
      );
    }

    const bundle = matchRoute(
      url.pathname,
      /^\/api\/threads\/([^/]+)\/handoff-bundle(?:\/apply)?$/,
    );
    if (bundle)
      return yield* badRequest.respond(
        Effect.gen(function* () {
          const thread = yield* (yield* ThreadService).get(ThreadId.make(bundle[0]!));
          if (thread.environment)
            return yield* Effect.fail(new Error("Use the machine hosting this thread."));
          if (!url.pathname.endsWith("/apply"))
            return yield* Effect.tryPromise(() => captureWorkingTreeBundle(thread.cwd));
          const input = yield* readAndDecode(request, HandoffBundle);
          return yield* Effect.tryPromise(() => applyWorkingTreeBundle(thread.cwd, input));
        }),
      );
    const match = matchRoute(
      url.pathname,
      /^\/api\/threads\/([^/]+)\/handoff-(export|release|complete|abort)$/,
    );
    if (!match && url.pathname !== "/api/threads/handoff-import") return null;

    const { localThreadHost: host } = yield* ThreadService;
    if (!match) {
      return yield* respond(
        readHandoff(request, HandoffImportInput).pipe(Effect.flatMap(host.importThread)),
      );
    }

    const id = ThreadId.make(match[0]!);
    switch (match[1]) {
      case "export":
        return yield* respond(
          readHandoff(request, HandoffExportInput).pipe(
            Effect.flatMap((input) => host.exportThread(id, input)),
          ),
        );
      case "release":
        return yield* respond(
          readHandoff(request, HandoffReleaseInput).pipe(
            Effect.flatMap((input) => host.releaseThread(id, input)),
          ),
        );
      case "complete":
        return yield* respondEmpty(
          readHandoff(request, HandoffCompleteInput).pipe(
            Effect.flatMap((input) => host.completeImport(id, input)),
          ),
        );
      default:
        return yield* respondEmpty(
          readHandoff(request, HandoffAbortInput).pipe(
            Effect.flatMap((input) => host.abortImport(id, input)),
          ),
        );
    }
  });
