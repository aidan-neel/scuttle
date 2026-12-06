import {
  DevicePollResponse,
  DeviceStartResponse,
  type MachineInfo,
  PairApproveResponse,
  PairPollResponse,
  PairStartResponse,
  strictParseOptions,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { Clock } from "../../src/clock.ts";
import { readCloudConfig } from "../../src/config.ts";
import { UpstreamFailed } from "../../src/errors.ts";
import { GithubOAuth } from "../../src/GithubOAuth.ts";
import { type CloudServerHandle, startCloudServer } from "../../src/server.ts";

export const PUBLIC_URL = "http://cloud.test";

export const START_MS = Date.UTC(2026, 11, 1, 12, 0, 0);

export const makeFakeClock = () => {
  let now = START_MS;

  return {
    now: () => now,
    advance: (ms: number) => {
      now += ms;
    },
    layer: Layer.succeed(Clock)(Clock.of({ now: () => now })),
  };
};

/** The OAuth `code` is the GitHub login; the id is derived from it so repeat sign-ins match. */
export const fakeGithubLayer = Layer.succeed(GithubOAuth)(
  GithubOAuth.of({
    authorizeUrl: (state) =>
      Effect.succeed(`https://github.test/login/oauth/authorize?state=${state}`),
    exchange: (code) =>
      code === "github-down"
        ? Effect.fail(
            new UpstreamFailed({ message: "GitHub sign-in failed. Start sign-in again." }),
          )
        : Effect.succeed({
            id: [...code].reduce(
              (hash, char) => (hash * 31 + char.charCodeAt(0)) % 1_000_000_007,
              7,
            ),
            login: code,
            name: `${code} tester`,
            avatarUrl: null,
          }),
  }),
);

export const ErrorBody = Schema.Struct({ error: Schema.String });

export const Health = Schema.Struct({ ok: Schema.Literal(true) });

export const MACHINE: MachineInfo = {
  name: "build-box",
  hostname: "build-box.local",
  os: "linux",
  arch: "x64",
  scuttleVersion: "0.2.0",
};

interface CallOptions {
  readonly method?: string;
  readonly body?: unknown;
  readonly token?: string;
  readonly cookie?: string;
  readonly origin?: string;
  readonly headers?: Record<string, string>;
}

export const cookieValue = (response: Response, name: string): string | null => {
  for (const cookie of response.headers.getSetCookie()) {
    const [pair = ""] = cookie.split(";");
    if (pair.startsWith(`${name}=`)) return pair.slice(name.length + 1);
  }

  return null;
};

export interface CloudHarness {
  readonly handle: CloudServerHandle;
  readonly clock: ReturnType<typeof makeFakeClock>;
  readonly call: (path: string, options?: CallOptions) => Promise<Response>;
  /** Decodes the body strictly with a contract schema, the way the CLI and local server do. */
  readonly json: <A>(
    schema: Schema.Decoder<A>,
    path: string,
    options?: CallOptions,
  ) => Promise<{ status: number; body: A }>;
  readonly signIn: (login: string) => Promise<{ sessionToken: string; cookie: string }>;
  readonly pairMachine: (
    sessionToken: string,
    machine?: MachineInfo,
  ) => Promise<{ environmentId: string; machineToken: string; pollSecret: string; code: string }>;
  readonly stop: () => Promise<void>;
}

export const bootCloud = async (
  env: Record<string, string | undefined> = {},
  options: { readonly liveGithub?: boolean } = {},
): Promise<CloudHarness> => {
  const config = await Effect.runPromise(
    readCloudConfig({
      SCUTTLE_CLOUD_PUBLIC_URL: PUBLIC_URL,
      SCUTTLE_CLOUD_PORT: "0",
      SCUTTLE_CLOUD_DB_PATH: ":memory:",
      GITHUB_CLIENT_ID: "test-client",
      GITHUB_CLIENT_SECRET: "test-secret",
      ...env,
    }),
  );
  const clock = makeFakeClock();
  const handle = await startCloudServer({
    config,
    clockLayer: clock.layer,
    ...(options.liveGithub ? {} : { githubOAuthLayer: fakeGithubLayer }),
  });

  const call = (path: string, callOptions: CallOptions = {}) => {
    const headers: Record<string, string> = { ...callOptions.headers };
    if (callOptions.token !== undefined) headers.Authorization = `Bearer ${callOptions.token}`;
    if (callOptions.cookie !== undefined) headers.Cookie = callOptions.cookie;
    if (callOptions.origin !== undefined) headers.Origin = callOptions.origin;
    if (callOptions.body !== undefined) headers["Content-Type"] = "application/json";

    return fetch(`${handle.url}${path}`, {
      method: callOptions.method ?? (callOptions.body === undefined ? "GET" : "POST"),
      headers,
      redirect: "manual",
      ...(callOptions.body === undefined ? {} : { body: JSON.stringify(callOptions.body) }),
    });
  };

  const json = async <A>(schema: Schema.Decoder<A>, path: string, callOptions?: CallOptions) => {
    const response = await call(path, callOptions);
    const raw: unknown = await response.json();

    return {
      status: response.status,
      body: Schema.decodeUnknownSync(schema)(raw, strictParseOptions),
    };
  };

  const browserSession = async (login: string, returnPath: string) => {
    const started = await call(`/v1/auth/github/start?return=${encodeURIComponent(returnPath)}`);
    const state = new URL(started.headers.get("location") ?? "").searchParams.get("state") ?? "";
    const stateCookie = cookieValue(started, "scuttle_oauth_state") ?? "";
    const callback = await call(`/v1/auth/github/callback?code=${login}&state=${state}`, {
      cookie: `scuttle_oauth_state=${stateCookie}`,
    });

    return `scuttle_session=${cookieValue(callback, "scuttle_session")}`;
  };

  const signIn = async (login: string) => {
    const cookie = await browserSession(login, "/device");
    const device = await json(DeviceStartResponse, "/v1/auth/device/start", {
      method: "POST",
    });
    const approved = await call("/v1/auth/device/approve", {
      body: { userCode: device.body.userCode },
      cookie,
      origin: PUBLIC_URL,
    });
    if (approved.status !== 204) throw new Error(`device approve answered ${approved.status}`);
    const polled = await json(DevicePollResponse, "/v1/auth/device/poll", {
      body: { deviceCode: device.body.deviceCode },
    });
    if (polled.body.status !== "approved")
      throw new Error(`device poll answered ${polled.body.status}`);

    return { sessionToken: polled.body.sessionToken, cookie };
  };

  const pairMachine = async (sessionToken: string, machine: MachineInfo = MACHINE) => {
    const started = await json(PairStartResponse, "/v1/environments/pair/start", {
      body: machine,
    });
    const approved = await json(PairApproveResponse, "/v1/environments/pair/approve", {
      body: { code: started.body.code },
      token: sessionToken,
    });
    const polled = await json(PairPollResponse, "/v1/environments/pair/poll", {
      body: { pollSecret: started.body.pollSecret },
    });
    if (polled.body.status !== "approved")
      throw new Error(`pair poll answered ${polled.body.status}`);

    return {
      environmentId: approved.body.environment.id,
      machineToken: polled.body.machineToken,
      pollSecret: started.body.pollSecret,
      code: started.body.code,
    };
  };

  return { handle, clock, call, json, signIn, pairMachine, stop: handle.stop };
};
