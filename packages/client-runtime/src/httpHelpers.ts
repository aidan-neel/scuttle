import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
export type { ClientRequestOptions } from "./connection.ts";
import {
  clientHeaders,
  type ClientRequestOptions,
  resolveBaseHttpUrl,
  ServerFetchError,
} from "./connection.ts";

export const lazyDecode = <A>(schema: Schema.Decoder<A>): ((input: unknown) => A) => {
  let fn: ((input: unknown) => A) | undefined;
  return (input) => {
    if (fn === undefined) fn = Schema.decodeUnknownSync(schema);
    return fn(input);
  };
};

export const describeApiError = (error: unknown, fallback: string): string => {
  if (error instanceof ServerFetchError && error.cause instanceof Error) {
    return error.cause.message;
  }
  return error instanceof Error && error.message.length > 0 ? error.message : fallback;
};

const extractErrorMessage = (payload: unknown, fallback: string): string => {
  if (typeof payload === "object" && payload !== null && "error" in payload) {
    const err = payload.error;
    if (typeof err === "string" && err.length > 0) return err;
  }
  return fallback;
};

const buildHeaders = (init: RequestInit | undefined, options?: ClientRequestOptions): Headers => {
  const headers = clientHeaders(options, init?.headers);
  if (
    init?.body !== undefined &&
    !(init.body instanceof FormData) &&
    !headers.has("Content-Type")
  ) {
    headers.set("Content-Type", "application/json");
  }
  return headers;
};

const send = (
  baseUrl: string | undefined,
  path: string,
  init: RequestInit | undefined,
  options?: ClientRequestOptions,
) =>
  Effect.gen(function* () {
    const endpoint = `${resolveBaseHttpUrl(baseUrl)}${path}`;
    const response = yield* Effect.tryPromise({
      try: () => fetch(endpoint, { ...init, headers: buildHeaders(init, options) }),
      catch: (cause) => new ServerFetchError({ endpoint, cause }),
    });
    return { endpoint, response };
  });

const readPayload = (response: Response): Effect.Effect<unknown> =>
  Effect.tryPromise(() => response.json()).pipe(Effect.orElseSucceed(() => null));

const statusError = (endpoint: string, response: Response, payload: unknown) =>
  new ServerFetchError({
    endpoint,
    status: response.status,
    cause: new Error(extractErrorMessage(payload, `HTTP ${response.status}`)),
  });

const fetchJsonPayload = (
  baseUrl: string | undefined,
  path: string,
  init: RequestInit | undefined,
  options?: ClientRequestOptions,
) =>
  Effect.gen(function* () {
    const { endpoint, response } = yield* send(baseUrl, path, init, options);
    const payload = yield* readPayload(response);

    if (!response.ok) return yield* statusError(endpoint, response, payload);
    return { endpoint, payload };
  });

export const requestJson = <A>(
  baseUrl: string | undefined,
  path: string,
  init: RequestInit | undefined,
  decode: (input: unknown) => Effect.Effect<A, unknown>,
  options?: ClientRequestOptions,
) =>
  Effect.gen(function* () {
    const { endpoint, payload } = yield* fetchJsonPayload(baseUrl, path, init, options);
    return yield* decode(payload).pipe(
      Effect.mapError((cause) => new ServerFetchError({ endpoint, cause })),
    );
  });

export const requestJsonSync = <A>(
  baseUrl: string | undefined,
  path: string,
  init: RequestInit | undefined,
  decode: (input: unknown) => A,
  options?: ClientRequestOptions,
) =>
  Effect.gen(function* () {
    const { endpoint, payload } = yield* fetchJsonPayload(baseUrl, path, init, options);
    return yield* Effect.try({
      try: () => decode(payload),
      catch: (cause) => new ServerFetchError({ endpoint, cause }),
    });
  });

export const requestVoid = (
  baseUrl: string | undefined,
  path: string,
  init: RequestInit | undefined,
  options?: ClientRequestOptions,
) =>
  Effect.gen(function* () {
    const { endpoint, response } = yield* send(baseUrl, path, init, options);
    if (!response.ok) {
      return yield* statusError(endpoint, response, yield* readPayload(response));
    }
  });

export const postJson = (body?: unknown): RequestInit =>
  body === undefined ? { method: "POST" } : { method: "POST", body: JSON.stringify(body) };

export const patchJson = (body: unknown): RequestInit => ({
  method: "PATCH",
  body: JSON.stringify(body),
});

export const putJson = (body: unknown): RequestInit => ({
  method: "PUT",
  body: JSON.stringify(body),
});
