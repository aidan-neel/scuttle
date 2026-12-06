import { strictParseOptions } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { BadRequest, PayloadTooLarge } from "../errors.ts";

const JSON_MAX_BODY_BYTES = 32 * 1024;

const tooLarge = (maxBytes: number) =>
  new PayloadTooLarge({ message: `Request body is larger than ${maxBytes} bytes.` });

/** Reads at most `maxBytes`, checking `Content-Length` first and then the bytes that arrive. */
const readCappedText = (
  request: Request,
  maxBytes: number,
): Effect.Effect<string, BadRequest | PayloadTooLarge> =>
  Effect.gen(function* () {
    const declared = Number(request.headers.get("content-length") ?? "0");
    if (declared > maxBytes) return yield* tooLarge(maxBytes);
    if (request.body === null) return "";

    const reader = request.body.getReader();
    const chunks: Array<Uint8Array> = [];
    let total = 0;
    while (true) {
      const { done, value } = yield* Effect.tryPromise({
        try: () => reader.read(),
        catch: () => new BadRequest({ message: "The request body could not be read." }),
      });
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        yield* Effect.promise(() => reader.cancel()).pipe(Effect.ignore);
        return yield* tooLarge(maxBytes);
      }
      chunks.push(value);
    }

    return Buffer.concat(chunks).toString("utf8");
  });

const MAX_SCHEMA_DETAIL = 300;

const describeSchemaError = (error: { readonly message: string }) => {
  const detail = error.message.replace(/\s+/g, " ").trim().slice(0, MAX_SCHEMA_DETAIL);

  return new BadRequest({ message: `Request body does not match the API: ${detail}` });
};

/** Decodes a JSON body strictly: an unknown key anywhere fails the request instead of being dropped. */
export const readJson = <A>(
  request: Request,
  schema: Schema.Decoder<A>,
  maxBytes = JSON_MAX_BODY_BYTES,
): Effect.Effect<A, BadRequest | PayloadTooLarge> =>
  Effect.gen(function* () {
    const text = yield* readCappedText(request, maxBytes);
    const raw = yield* Effect.try({
      try: (): unknown => JSON.parse(text),
      catch: () => new BadRequest({ message: "Request body must be valid JSON." }),
    });

    return yield* Schema.decodeUnknownEffect(schema)(raw, strictParseOptions).pipe(
      Effect.mapError(describeSchemaError),
    );
  });
