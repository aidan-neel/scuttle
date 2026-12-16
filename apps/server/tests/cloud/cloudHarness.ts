import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { ThreadTurn, type ServerPushEvent, UpdateProfileRequest } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { CloudFetch } from "../../src/cloud/cloudClient.ts";
import type { CloudProjectsServiceOptions } from "../../src/cloud/CloudProjectsService.ts";
import { handleApiRequest } from "../../src/httpRoutes.ts";
import type { UpdateServiceOptions } from "../../src/services/UpdateService.ts";
import { makeAppLayer } from "../../src/server.ts";
import { apiRequest, runApp, type AppServices } from "../support/appRun.ts";
import * as EventBus from "../../src/services/EventBus.ts";

export const CLOUD_URL = "https://cloud.test";

export interface RecordedCall {
  readonly url: string;
  readonly method: string;
  readonly authorization: string | null;
  readonly body: string | null;
}

export type CloudHandler = (call: RecordedCall) => Response | Promise<Response>;

export const json = (body: unknown, status = 200) => Response.json(body, { status });

export const USER = {
  id: "user_1",
  login: "ada",
  name: "Ada",
  avatarUrl: null,
  createdAt: "2026-01-01T00:00:00Z",
};

export const PASSWORD_USER = {
  ...USER,
  id: "user_2",
  login: "grace",
  name: "Grace",
  provider: "email",
  email: "grace@example.com",
};

export const ACCOUNT_HASH = "a".repeat(64);

export const SESSION_TOKEN = "session-token-0123456789abcdef";

const updatedProfile = (body: string | null) => {
  const { displayName, email } = Schema.decodeUnknownSync(UpdateProfileRequest)(
    JSON.parse(body ?? "{}"),
  );

  return {
    ...PASSWORD_USER,
    ...(displayName === undefined ? {} : { name: displayName }),
    ...(email === undefined ? {} : { email }),
    hasPassword: true,
  };
};

export const standardHandler: CloudHandler = (call) => {
  const { pathname } = new URL(call.url);
  if (pathname === "/v1/auth/device/start") {
    return json({
      deviceCode: "device-code-0123456789abcdef",
      userCode: "K7QD-3MXH",
      verificationUri: `${CLOUD_URL}/device`,
      verificationUriComplete: `${CLOUD_URL}/device?code=K7QD-3MXH`,
      expiresAt: "2026-12-06T00:10:00Z",
      intervalSeconds: 2,
    });
  }
  if (pathname === "/v1/auth/device/poll") {
    return json({ status: "approved", sessionToken: SESSION_TOKEN, user: USER });
  }
  if (pathname === "/v1/auth/me") {
    return json({ user: USER, accountHash: ACCOUNT_HASH });
  }
  if (pathname === "/v1/auth/password/login" || pathname === "/v1/auth/password/signup") {
    return json({ sessionToken: SESSION_TOKEN, user: PASSWORD_USER });
  }
  if (pathname === "/v1/auth/profile" && call.method === "PATCH") {
    return json({ user: updatedProfile(call.body) });
  }
  if (pathname === "/v1/auth/password/change") {
    return json({ ok: true, user: { ...PASSWORD_USER, hasPassword: true } });
  }
  if (pathname === "/v1/auth/logout" || pathname === "/v1/account") {
    return new Response(null, { status: 204 });
  }
  if (pathname === "/v1/telemetry/events") return json({ accepted: 1 }, 202);

  return json({ error: `Unhandled ${call.method} ${pathname}` }, 404);
};

export const makeFakeCloud = (initial: CloudHandler = standardHandler) => {
  const calls: RecordedCall[] = [];
  const state = { handler: initial };
  const fetch: CloudFetch = async (url, init) => {
    const call: RecordedCall = {
      url,
      method: init.method ?? "GET",
      authorization: new Headers(init.headers).get("authorization"),
      body: typeof init.body === "string" ? init.body : null,
    };
    calls.push(call);

    return state.handler(call);
  };

  return {
    calls,
    fetch,
    setHandler: (handler: CloudHandler) => {
      state.handler = handler;
    },
    telemetryCalls: () => calls.filter((call) => call.url.endsWith("/v1/telemetry/events")),
  };
};

export const cloudFilePath = (dataDir: string) => NodePath.join(dataDir, "cloud-account.json");

export const readCloudFile = (dataDir: string) =>
  NodeFS.readFileSync(cloudFilePath(dataDir), "utf8");

export const decodeTurn = Schema.decodeUnknownSync(ThreadTurn);

export const completedTurn = (
  id: string,
  extra: { readonly userMessage?: string; readonly model?: string; readonly status?: string } = {},
) =>
  decodeTurn({
    id,
    threadId: "thread_1",
    userMessage: extra.userMessage ?? "hello",
    assistantMessage: "world",
    thinkingText: "",
    status: extra.status ?? "completed",
    startedAt: "2026-12-06T00:00:00.000Z",
    completedAt: "2026-12-06T00:00:05.500Z",
    durationMs: 5500,
    costUsd: 0.25,
    usage: { inputTokens: 1000, outputTokens: 200, cacheReadTokens: 50, cacheCreationTokens: 7 },
    modelSelection: {
      providerId: "my-work-claude",
      providerKind: "claude",
      model: extra.model ?? "claude-sonnet-4-5",
    },
    activities: [],
    approvals: [],
  });

export interface CloudAppOptions {
  readonly dataDir: string;
  readonly dbPath?: string | undefined;
  readonly fake: ReturnType<typeof makeFakeCloud>;
  readonly cloudUrl?: string;
  readonly cloudUrlRejectedBy?: "SCUTTLE_CONNECT_URL" | "SCUTTLE_CLOUD_URL" | null;
  readonly telemetryBlockedBy?: "DO_NOT_TRACK" | "SCUTTLE_TELEMETRY" | null;
  readonly enableTelemetry?: boolean;
  readonly enablePush?: boolean;
  readonly autoSyncFleet?: boolean;
  readonly cloudProjects?: CloudProjectsServiceOptions;
  readonly cloudNow?: () => Date;
  readonly updateOptions?: UpdateServiceOptions;
}

export const runCloudApp = (
  options: CloudAppOptions,
  body: (
    events: ServerPushEvent[],
    publish: (event: ServerPushEvent) => Effect.Effect<void, never, AppServices>,
  ) => Effect.Effect<void, unknown, AppServices>,
) =>
  runApp(
    (events) =>
      body(events, (event) => Effect.flatMap(EventBus.EventBus, (bus) => bus.publish(event))),
    makeAppLayer(
      {
        dbPath: options.dbPath ?? ":memory:",
        dataDir: options.dataDir,
        seedCwdProject: false,
        cloud: {
          url: options.cloudUrl ?? CLOUD_URL,
          urlRejectedBy: options.cloudUrlRejectedBy ?? null,
          telemetryBlockedBy: options.telemetryBlockedBy ?? null,
        },
      },
      undefined,
      undefined,
      undefined,
      {
        cloudFetch: options.fake.fetch,
        enableRemoteHandoffs: false,
        ...(options.cloudNow === undefined ? {} : { cloudNow: options.cloudNow }),
        enableTelemetry: options.enableTelemetry ?? false,
        pushNotifierOptions: { enabled: options.enablePush ?? false },
        cloudFleetOptions: { autoSync: options.autoSyncFleet ?? false },
        ...(options.updateOptions === undefined ? {} : { updateOptions: options.updateOptions }),
        ...(options.cloudProjects === undefined
          ? {}
          : { cloudProjectsOptions: options.cloudProjects }),
      },
    ),
  );

export const readJson = (response: Response | null) =>
  Effect.promise(async () => ({
    status: response?.status ?? 0,
    body: response === null ? null : ((await response.json().catch(() => null)) as unknown),
  }));

export const call = (method: string, path: string, body?: unknown) =>
  Effect.flatMap(apiRequest(method, path, body), readJson);

/** Like `call`, but with the raw body and headers a browser on another page could send. */
export const rawCall = (
  method: string,
  path: string,
  init: { readonly headers?: Record<string, string>; readonly body?: string } = {},
) => {
  const url = `http://127.0.0.1${path}`;
  const request = new Request(url, { method, headers: init.headers, body: init.body });

  return Effect.flatMap(handleApiRequest(request, new URL(url)), readJson);
};

export const signIn = Effect.gen(function* () {
  yield* call("POST", "/api/cloud/signin/start");
  return yield* call("POST", "/api/cloud/signin/poll");
});
