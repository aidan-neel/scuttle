import { strictParseOptions } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { describeSchemaError, jsonError, makeResponders } from "../httpHelpers.ts";
import { CloudRequestError, CloudSignedOutError, CloudUnavailableError } from "./cloudErrors.ts";

export const cloudResponders = makeResponders((error) => {
  if (error instanceof CloudSignedOutError) return jsonError(error.message, 401);
  if (error instanceof CloudUnavailableError) return jsonError(error.message, 503);
  if (error instanceof CloudRequestError) {
    return jsonError(error.message, error.status >= 400 && error.status < 600 ? error.status : 502);
  }

  return jsonError(error.message, 400);
});

const isJsonContentType = (header: string | null) =>
  header?.split(";")[0]?.trim().toLowerCase() === "application/json";

export const readStrict = <A>(request: Request, schema: Schema.Decoder<A>) =>
  Effect.gen(function* () {
    if (!isJsonContentType(request.headers.get("content-type"))) {
      return yield* Effect.fail(
        new CloudRequestError({
          status: 415,
          detail: "Send the request body as JSON with Content-Type: application/json.",
        }),
      );
    }

    const raw: unknown = yield* Effect.tryPromise({
      try: () => request.json(),
      catch: () => new Error("Request body must be valid JSON."),
    });

    return yield* Schema.decodeUnknownEffect(schema)(raw, strictParseOptions).pipe(
      Effect.mapError(describeSchemaError),
    );
  });
