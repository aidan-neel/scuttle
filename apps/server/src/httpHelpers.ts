import type { SendTurnResult } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const jsonError = (message: string, status: number): Response =>
  Response.json({ error: message }, { status });

type ErrorWithMessage = { readonly message: string };

/** Builds a route module's JSON and 204 responders around its error-to-status mapping. */
export const makeResponders = (toErrorResponse: (error: ErrorWithMessage) => Response) => ({
  respond: <A, E extends ErrorWithMessage, R>(effect: Effect.Effect<A, E, R>, status = 200) =>
    effect.pipe(
      Effect.map((body) => Response.json(body, { status })),
      Effect.catch((error) => Effect.succeed(toErrorResponse(error))),
    ),
  respondEmpty: <A, E extends ErrorWithMessage, R>(effect: Effect.Effect<A, E, R>) =>
    effect.pipe(
      Effect.map(() => new Response(null, { status: 204 })),
      Effect.catch((error) => Effect.succeed(toErrorResponse(error))),
    ),
});

export const badRequest = makeResponders((error) => jsonError(error.message, 400));

export const notFound = makeResponders((error) => jsonError(error.message, 404));

/** 404 when the service reports a missing entity, 400 for anything else. */
export const notFoundOrBadRequest = (error: ErrorWithMessage): Response =>
  jsonError(error.message, error.message.includes("was not found") ? 404 : 400);

export const notFoundByMessage = makeResponders(notFoundOrBadRequest);

const MAX_SCHEMA_DETAIL = 200;

export const describeSchemaError = (error: { readonly message: string }): Error => {
  const [first = "", ...rest] = error.message.split("\n");
  const at = rest.map((line) => line.trim()).find((line) => line.startsWith("at "));
  const path = at
    ?.slice(3)
    .replace(/^\[|\]$/g, "")
    .split("][")
    .map((part) => part.replace(/^"|"$/g, ""))
    .join(".");
  const detail = first.trim().slice(0, MAX_SCHEMA_DETAIL);
  if (detail.length === 0) return new Error("Request body did not match expected schema.");
  return new Error(path ? `Invalid ${path}: ${detail}` : `Invalid request body: ${detail}`);
};

export const readAndDecode = <A>(request: Request, schema: Schema.Decoder<A>) =>
  Effect.gen(function* () {
    const raw: unknown = yield* Effect.tryPromise({
      try: () => request.json(),
      catch: () => new Error("Request body must be valid JSON."),
    });
    return yield* Schema.decodeUnknownEffect(schema)(raw).pipe(
      Effect.mapError(describeSchemaError),
    );
  });

export const readOptionalAndDecode = <A>(
  request: Request,
  schema: Schema.Decoder<A>,
  fallback: A,
): Effect.Effect<A, Error> =>
  Effect.gen(function* () {
    const text = yield* Effect.tryPromise({
      try: () => request.text(),
      catch: () => new Error("Failed to read request body."),
    });
    if (text.trim().length === 0) return fallback;
    let raw: unknown;
    try {
      raw = JSON.parse(text);
    } catch {
      return yield* Effect.fail(new Error("Request body must be valid JSON."));
    }
    return yield* Schema.decodeUnknownEffect(schema)(raw).pipe(
      Effect.mapError(describeSchemaError),
    );
  });

export const matchRoute = (pathname: string, pattern: RegExp): ReadonlyArray<string> | null => {
  const match = pattern.exec(pathname);
  if (!match) return null;
  return match.slice(1).map((segment) => decodeURIComponent(segment));
};

/** A send's result, with a started or steered turn's fields also at the top for older clients. */
export const sendTurnResultBody = (result: SendTurnResult) =>
  result.kind === "queued"
    ? { kind: "queued", disposition: "queued", queuedTurn: result.queuedTurn }
    : { ...result.turn, kind: result.kind, disposition: result.kind, turn: result.turn };
