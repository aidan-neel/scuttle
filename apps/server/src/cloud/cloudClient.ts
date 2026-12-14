import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { CloudRequestError, CloudSignedOutError, CloudUnavailableError } from "./cloudErrors.ts";

const REQUEST_TIMEOUT_MS = 10_000;

export type CloudFetch = (input: string, init: RequestInit) => Promise<Response>;

export interface CloudCall {
  readonly baseUrl: string;
  readonly method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  readonly path: string;
  readonly token?: string;
  readonly body?: unknown;
}

const errorText = (body: unknown, status: number): string => {
  if (typeof body === "object" && body !== null && "error" in body) {
    const { error } = body;
    if (typeof error === "string" && error.length > 0) return error;
  }
  return `Scuttle Connect answered with status ${status}.`;
};

const parseJson = (text: string): unknown => {
  if (text.length === 0) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

export const makeCloudClient = (fetchFn: CloudFetch) => {
  const send = (call: CloudCall) =>
    Effect.tryPromise({
      try: async (signal) => {
        const response = await fetchFn(`${call.baseUrl}${call.path}`, {
          method: call.method,
          headers: {
            ...(call.body === undefined ? {} : { "Content-Type": "application/json" }),
            ...(call.token === undefined ? {} : { Authorization: `Bearer ${call.token}` }),
          },
          ...(call.body === undefined ? {} : { body: JSON.stringify(call.body) }),
          signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
        });
        return { status: response.status, body: parseJson(await response.text()) };
      },
      catch: () => new CloudUnavailableError({ cloudUrl: call.baseUrl }),
    });

  const request = <A>(call: CloudCall, schema: Schema.Decoder<A>) =>
    Effect.gen(function* () {
      const response = yield* send(call);
      if (response.status === 401 && call.token !== undefined) {
        return yield* Effect.fail(new CloudSignedOutError());
      }
      if (response.status < 200 || response.status >= 300) {
        return yield* Effect.fail(
          new CloudRequestError({
            status: response.status,
            detail: errorText(response.body, response.status),
            body: response.body,
          }),
        );
      }

      return yield* Schema.decodeUnknownEffect(schema)(response.body).pipe(
        Effect.mapError(
          () =>
            new CloudRequestError({
              status: 502,
              detail: "Scuttle Connect sent a reply this version of Scuttle cannot read.",
            }),
        ),
      );
    });

  const requestEmpty = (call: CloudCall) => request(call, Schema.Unknown).pipe(Effect.asVoid);

  return { request, requestEmpty };
};

export type CloudClient = ReturnType<typeof makeCloudClient>;
