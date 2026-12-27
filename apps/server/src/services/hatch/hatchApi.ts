import type { HatchMachineInput } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { readRemoteBody } from "../environment/remote/transportRace.ts";
import { redactSecrets } from "../gitForge/redact.ts";
import { HatchError } from "./hatchError.ts";
import { HostKey } from "./hatchHostKey.ts";

const CLIENT_ID = "Scuttle";
const SCOPE = "read workspaces ssh";
const MAX_RESPONSE_BYTES = 1024 * 1024;
const REQUEST_TIMEOUT = "30 seconds";
const LOCAL_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1", "[::1]"]);

/** The origin of the address a user typed, or null when a token must not be sent there. */
export const parseHatchAddress = (raw: string): string | null => {
  const text = raw.trim();
  const url = URL.parse(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`);
  if (url === null || url.username !== "" || url.password !== "") return null;
  const safe =
    url.protocol === "https:" || (url.protocol === "http:" && LOCAL_HOSTS.has(url.hostname));

  return safe ? url.origin : null;
};

/** hatch's text on one line, short enough to show and without the secrets it was sent. */
export const cleanText = (text: string, secrets: ReadonlyArray<string> = []): string =>
  redactSecrets(text, secrets)
    .replace(/[\p{Cc}\p{Cf}]+/gu, " ")
    .trim()
    .slice(0, 500);

const DeviceCode = Schema.Struct({
  device_code: Schema.String,
  user_code: Schema.String.check(Schema.isPattern(/^[A-Z0-9-]{4,20}$/)),
  verification_uri_complete: Schema.String,
  expires_in: Schema.Number,
  interval: Schema.Number,
});
export type DeviceCode = typeof DeviceCode.Type;

const TokenAnswer = Schema.Union([
  Schema.Struct({ access_token: Schema.String, expires_in: Schema.Number }),
  Schema.Struct({ error: Schema.String }),
]);

const Account = Schema.Struct({
  user: Schema.String,
  options: Schema.Struct({
    sizes: Schema.NullOr(
      Schema.Array(
        Schema.Struct({ name: Schema.String, cpu: Schema.String, memory: Schema.String }),
      ),
    ),
    defaultSize: Schema.String,
  }),
  ssh: Schema.Struct({ host: Schema.String, port: Schema.Number, hostKey: HostKey }),
});

const Waited = Schema.Struct({
  workspace: Schema.Struct({
    state: Schema.String,
    setupStatus: Schema.optionalKey(Schema.String),
  }),
  ready: Schema.Boolean,
  /** The user has to do what `next` says. A sleeping workspace is blocked too. */
  blocked: Schema.optionalKey(Schema.Boolean),
  next: Schema.String,
});

const decodeError = Schema.decodeUnknownOption(
  Schema.Struct({
    error: Schema.String,
    error_description: Schema.optionalKey(Schema.String),
  }),
);

interface HatchRequest {
  readonly method: "GET" | "POST" | "DELETE";
  readonly path: string;
  readonly token?: string;
  readonly form?: Readonly<Record<string, string>>;
  readonly json?: unknown;
}

const send = (origin: string, { method, path, token, form, json }: HatchRequest) =>
  Effect.tryPromise({
    try: async (signal) => {
      const response = await fetch(`${origin}/api/v1${path}`, {
        method,
        redirect: "manual",
        signal,
        headers: {
          Accept: "application/json",
          ...(token === undefined ? {} : { Authorization: `Bearer ${token}` }),
          ...(json === undefined ? {} : { "Content-Type": "application/json" }),
        },
        ...(form === undefined ? {} : { body: new URLSearchParams(form) }),
        ...(json === undefined ? {} : { body: JSON.stringify(json) }),
      });

      return { status: response.status, body: await readRemoteBody(response, MAX_RESPONSE_BYTES) };
    },
    catch: (cause) =>
      new HatchError({
        reason: "unreachable",
        detail: `Couldn't reach ${origin}: ${cleanText(String(cause), token === undefined ? [] : [token])}`,
      }),
  }).pipe(
    Effect.timeoutOrElse({
      duration: REQUEST_TIMEOUT,
      orElse: () =>
        Effect.fail(
          new HatchError({ reason: "unreachable", detail: `${origin} took too long to answer.` }),
        ),
    }),
    Effect.flatMap(({ status, body }) => {
      if (status >= 300 && status < 400) {
        return Effect.fail(
          new HatchError({
            reason: "invalid",
            detail: `${origin} redirects to another address. Enter the address hatch itself uses.`,
          }),
        );
      }

      return Effect.try({
        try: (): { readonly status: number; readonly payload: unknown } => ({
          status,
          payload: JSON.parse(body?.toString() ?? ""),
        }),
        catch: () => unexpectedAnswer(origin, status),
      });
    }),
  );

const unexpectedAnswer = (origin: string, status: number) =>
  new HatchError({
    reason: status >= 500 ? "unreachable" : "invalid",
    detail: `${origin} didn't answer like a hatch server (HTTP ${status}). Check the address, and that its version has the API.`,
  });

const refusal = (
  origin: string,
  { status, payload }: { readonly status: number; readonly payload: unknown },
  secrets: ReadonlyArray<string>,
) => {
  if (status === 401) {
    return new HatchError({
      reason: "unauthorized",
      detail: "hatch no longer accepts this connection. Connect again.",
    });
  }
  const answer = decodeError(payload);
  if (answer._tag === "None") return unexpectedAnswer(origin, status);

  return new HatchError({
    reason: status >= 500 ? "unreachable" : "refused",
    detail: `hatch says: ${cleanText(answer.value.error_description ?? answer.value.error, secrets)}`,
  });
};

const request = <A>(origin: string, options: HatchRequest, schema: Schema.Decoder<A>) =>
  send(origin, options).pipe(
    Effect.flatMap((answer) =>
      answer.status >= 200 && answer.status < 300
        ? Schema.decodeUnknownEffect(schema)(answer.payload).pipe(
            Effect.mapError(() => unexpectedAnswer(origin, answer.status)),
          )
        : Effect.fail(refusal(origin, answer, options.token === undefined ? [] : [options.token])),
    ),
  );

export const requestDeviceCode = Effect.fn("HatchApi.requestDeviceCode")((origin: string) =>
  request(
    origin,
    { method: "POST", path: "/connect/device", form: { client_id: CLIENT_ID, scope: SCOPE } },
    DeviceCode,
  ),
);

export const requestToken = Effect.fn("HatchApi.requestToken")(function* (
  origin: string,
  deviceCode: string,
) {
  const answer = yield* send(origin, {
    method: "POST",
    path: "/connect/token",
    form: {
      grant_type: "urn:ietf:params:oauth:grant-type:device_code",
      device_code: deviceCode,
      client_id: CLIENT_ID,
    },
  });
  if (answer.status !== 200 && answer.status !== 400) {
    return yield* refusal(origin, answer, [deviceCode]);
  }

  return yield* Schema.decodeUnknownEffect(TokenAnswer)(answer.payload).pipe(
    Effect.mapError(() => unexpectedAnswer(origin, answer.status)),
  );
});

/** The calls Scuttle makes as the user who connected it. */
export const makeHatchApi = (origin: string, token: string) => ({
  account: Effect.fn("HatchApi.account")(() =>
    request(origin, { method: "GET", path: "/account", token }, Account),
  ),
  /** Revokes the token, and the keys registered with it. */
  disconnect: Effect.fn("HatchApi.disconnect")(() =>
    request(origin, { method: "DELETE", path: "/app", token }, Schema.Unknown),
  ),
  registerKey: Effect.fn("HatchApi.registerKey")((computer: string, publicKey: string) =>
    request(
      origin,
      {
        method: "POST",
        path: "/computers",
        token,
        json: { computer, publicKey },
      },
      Schema.Unknown,
    ),
  ),
  createWorkspace: Effect.fn("HatchApi.createWorkspace")(
    (input: HatchMachineInput & { readonly setup: string }) =>
      request(origin, { method: "POST", path: "/workspaces", token, json: input }, Schema.Unknown),
  ),
  /** Answers once the workspace is ready or needs its owner, or after `timeout=20s`. */
  waitForWorkspace: Effect.fn("HatchApi.waitForWorkspace")((name: string) =>
    request(
      origin,
      {
        method: "GET",
        path: `/workspaces/${encodeURIComponent(name)}/wait?timeout=20s`,
        token,
      },
      Waited,
    ),
  ),
});
export type HatchApi = ReturnType<typeof makeHatchApi>;
