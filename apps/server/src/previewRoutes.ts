import {
  PreviewActionInput,
  PreviewAppearanceInput,
  PreviewEvaluateInput,
  PreviewNavigateInput,
  PreviewOpenInput,
  PreviewResizeInput,
  PreviewWaitForInput,
} from "@scuttle/contracts";
import { PreviewTabId, ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { jsonError, matchRoute, readAndDecode, readOptionalAndDecode } from "./httpHelpers.ts";
import * as PreviewService from "./services/PreviewService.ts";

const SnapshotBodySchema = Schema.Struct({
  includeImage: Schema.optionalKey(Schema.Boolean),
  savePath: Schema.optionalKey(Schema.String),
});

const decodeThreadId = Schema.decodeUnknownOption(ThreadId);

const ERROR_STATUS: Record<PreviewService.PreviewErrorReason, number> = {
  invalid: 400,
  "not-found": 404,
  browser: 502,
};

const toErrorResponse = (error: { readonly message: string }): Response =>
  jsonError(
    error.message,
    error instanceof PreviewService.PreviewServiceError ? ERROR_STATUS[error.reason] : 400,
  );

const respondJson = <A, E extends { readonly message: string }, R>(
  effect: Effect.Effect<A, E, R>,
  status = 200,
) =>
  effect.pipe(
    Effect.map((body) => Response.json(body, { status })),
    Effect.catch((error) => Effect.succeed(toErrorResponse(error))),
  );

export const handlePreviewApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<Response | null, never, PreviewService.PreviewService> =>
  Effect.gen(function* () {
    const pathname = url.pathname;
    if (pathname !== "/api/preview" && !pathname.startsWith("/api/preview/")) {
      return null;
    }

    const method = request.method.toUpperCase();
    const preview = yield* PreviewService.PreviewService;

    if (pathname === "/api/preview/tabs") {
      if (method === "GET") {
        const rawThreadId = url.searchParams.get("threadId");
        if (rawThreadId !== null && rawThreadId.length > 0) {
          const parsedThreadId = decodeThreadId(rawThreadId);
          if (parsedThreadId._tag === "None") {
            return jsonError("Invalid threadId query parameter.", 400);
          }
          return yield* respondJson(preview.listTabs(parsedThreadId.value));
        }
        return yield* respondJson(preview.listTabs());
      }
      if (method === "POST") {
        return yield* respondJson(
          readAndDecode(request, PreviewOpenInput).pipe(
            Effect.flatMap((input) => preview.openTab(input)),
          ),
          201,
        );
      }
    }

    const tabById = matchRoute(pathname, /^\/api\/preview\/tabs\/([^/]+)$/);
    if (tabById !== null) {
      const tabId = PreviewTabId.make(tabById[0]!);
      if (method === "GET") {
        return yield* respondJson(preview.getTab(tabId));
      }
      if (method === "DELETE") {
        return yield* preview.closeTab(tabId).pipe(
          Effect.map(() => new Response(null, { status: 204 })),
          Effect.catch((error) => Effect.succeed(toErrorResponse(error))),
        );
      }
    }

    const tabAction = matchRoute(
      pathname,
      /^\/api\/preview\/tabs\/([^/]+)\/(navigate|resize|appearance|snapshot|action|evaluate|wait|screenshot)$/,
    );
    if (tabAction !== null) {
      const tabId = PreviewTabId.make(tabAction[0]!);
      const action = tabAction[1]!;

      if (action === "screenshot" && method === "GET") {
        return yield* preview.captureScreenshot(tabId).pipe(
          Effect.map(
            (bytes) =>
              new Response(new Uint8Array(bytes), {
                status: 200,
                headers: {
                  "Content-Type": "image/png",
                  "Cache-Control": "no-store",
                },
              }),
          ),
          Effect.catch((error) => Effect.succeed(toErrorResponse(error))),
        );
      }

      if (method === "POST") {
        switch (action) {
          case "navigate":
            return yield* respondJson(
              readAndDecode(request, PreviewNavigateInput).pipe(
                Effect.flatMap((input) => preview.navigate(tabId, input)),
              ),
            );
          case "resize":
            return yield* respondJson(
              readAndDecode(request, PreviewResizeInput).pipe(
                Effect.flatMap((input) => preview.resize(tabId, input)),
              ),
            );
          case "appearance":
            return yield* respondJson(
              readAndDecode(request, PreviewAppearanceInput).pipe(
                Effect.flatMap((input) => preview.setAppearance(tabId, input)),
              ),
            );
          case "snapshot":
            return yield* respondJson(
              readOptionalAndDecode(request, SnapshotBodySchema, {}).pipe(
                Effect.flatMap((opts) => preview.snapshot(tabId, opts)),
              ),
            );
          case "action":
            return yield* respondJson(
              readAndDecode(request, PreviewActionInput).pipe(
                Effect.flatMap((input) => preview.performAction(tabId, input)),
              ),
            );
          case "evaluate":
            return yield* respondJson(
              readAndDecode(request, PreviewEvaluateInput).pipe(
                Effect.flatMap((input) => preview.evaluate(tabId, input)),
              ),
            );
          case "wait":
            return yield* respondJson(
              readAndDecode(request, PreviewWaitForInput).pipe(
                Effect.flatMap((input) => preview.waitFor(tabId, input)),
              ),
            );
        }
      }
    }

    return null;
  });
