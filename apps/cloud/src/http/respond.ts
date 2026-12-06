import * as Effect from "effect/Effect";
import { type CloudError, errorResponse } from "../errors.ts";

/** Database failures are logged by operation and SQLite message only, never with request data. */
export const handleError = (error: CloudError): Effect.Effect<Response> =>
  error._tag === "DatabaseError"
    ? Effect.logError(`${error.message} ${String(error.cause)}`).pipe(
        Effect.as(errorResponse(error)),
      )
    : Effect.succeed(errorResponse(error));

export const respondWith = <A, E extends CloudError, R>(
  effect: Effect.Effect<A, E, R>,
  toResponse: (value: A) => Response,
): Effect.Effect<Response, never, R> =>
  effect.pipe(Effect.map(toResponse), Effect.catch(handleError));

export const respond = <A, E extends CloudError, R>(effect: Effect.Effect<A, E, R>, status = 200) =>
  respondWith(effect, (body) => Response.json(body, { status }));

export const respondEmpty = <A, E extends CloudError, R>(effect: Effect.Effect<A, E, R>) =>
  respondWith(effect, () => new Response(null, { status: 204 }));
