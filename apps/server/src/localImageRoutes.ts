import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import { jsonError, matchRoute } from "./httpHelpers.ts";
import { fitForDisplay, readDisplayBounds } from "./services/displayImage.ts";
import * as LocalImageService from "./services/LocalImageService.ts";

export const handleLocalImageApiRequest = (
  request: Request,
  url: URL,
): Effect.Effect<Response | null, never, LocalImageService.LocalImageService> =>
  Effect.gen(function* () {
    const image = matchRoute(url.pathname, /^\/api\/threads\/([^/]+)\/local-image$/);
    const status = matchRoute(url.pathname, /^\/api\/threads\/([^/]+)\/local-image\/status$/);
    const match = image ?? status;
    if (request.method.toUpperCase() !== "GET" || match === null) return null;
    const target = url.searchParams.get("path");
    if (target === null || target.length === 0) {
      return jsonError("Pass the image path in the `path` query parameter.", 400);
    }
    const images = yield* LocalImageService.LocalImageService;
    const threadId = ThreadId.make(match[0]!);
    if (status !== null) {
      return Response.json(yield* images.threadImageStatus(threadId, target));
    }
    return yield* images.readThreadImage(threadId, target).pipe(
      Effect.flatMap((image) => fitForDisplay(image, readDisplayBounds(url.searchParams))),
      Effect.map(
        (image) =>
          new Response(new Uint8Array(image.bytes), {
            status: 200,
            headers: {
              "Content-Type": image.mimeType,
              "Content-Security-Policy": "default-src 'none'; sandbox",
              "X-Content-Type-Options": "nosniff",
              "Cache-Control": "private, max-age=60",
            },
          }),
      ),
      Effect.catch((error) => Effect.succeed(jsonError(error.message, error.httpStatus))),
    );
  });
