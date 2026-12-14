import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { EnvironmentId } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../../src/config.ts";
import * as Cloud from "../../src/cloud/CloudSyncService.ts";
import * as State from "../../src/cloud/cloudStateStore.ts";
import { makeCredsSignal } from "../../src/cloud/machineCreds.ts";
import * as Heartbeat from "../../src/cloud/MachineHeartbeat.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import {
  CLOUD_URL,
  json,
  makeFakeCloud,
  PASSWORD_USER,
  SESSION_TOKEN,
  standardHandler,
  USER,
} from "./cloudHarness.ts";
import { makeFakeUpdates } from "./fakeUpdates.ts";

const dirs = useTempDirs();
export const when = "2026-12-06T00:00:00.000Z";
const password = {
  mode: "sign-in",
  email: PASSWORD_USER.email,
  password: "test-password",
} as const;
export const environment = {
  id: EnvironmentId.make("env_1"),
  name: "box",
  hostname: "box.local",
  os: "linux",
  arch: "x64",
  scuttleVersion: "0.2.0",
  status: "online",
  localServer: "up",
  lastSeenAt: null,
  createdAt: when,
};
export const approved = {
  environmentId: environment.id,
  environmentName: environment.name,
  machineToken: "machine-token-0123456789abcdef",
  accountLogin: PASSWORD_USER.login.toUpperCase(),
};
export const pollSecret = "poll-secret-0123456789abcdef";
export const code = "K7QD-3MXH";

export const waitFor = (ready: () => boolean) =>
  Effect.gen(function* () {
    while (!ready()) yield* Effect.yieldNow;
  }).pipe(Effect.timeout("2 seconds"));

export const settled = Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));

export const setup = (startupRetryMs = [10, 20]) => {
  const dataDir = dirs.make("scuttle-auto-pair-");
  const path = join(dataDir, "cloud.json");
  const state = () => State.makeStateStore(State.cloudStatePath(dataDir)).get();
  const remote = {
    linked: false,
    credentialsAtDelete: false,
    rejectUserDelete: false,
    fail: "",
    status: 503,
    replaceOnPoll: false,
    replaceOnDelete: false,
    replaceOnRevoke: false,
    corruptOnPoll: false,
    blockState: false,
    holdStart: false,
    url: CLOUD_URL,
  };
  let sequence = 0;
  const nextToken = () => SESSION_TOKEN + "-" + ++sequence;
  const fake = makeFakeCloud((call) => {
    const route = new URL(call.url).pathname;
    if (route.endsWith("/device/poll"))
      return json({ status: "approved", sessionToken: nextToken(), user: USER });
    if (route.endsWith("/password/login"))
      return json({ sessionToken: nextToken(), user: PASSWORD_USER });
    if (remote.holdStart && route.endsWith("/pair/start")) return new Promise<Response>(() => {});
    if (remote.fail && remote.fail.split(",").some((suffix) => route.endsWith(suffix)))
      return json({}, remote.status);
    if (route.endsWith("/pair/start"))
      return json({
        code,
        pollSecret,
        approveUrl: CLOUD_URL + "/pair",
        expiresAt: when,
        intervalSeconds: 2,
      });
    if (route.endsWith("/pair/approve")) {
      remote.linked = true;
      return json({ environment });
    }
    if (route.endsWith("/pair/poll")) {
      if (remote.blockState) {
        rmSync(State.cloudStatePath(dataDir));
        mkdirSync(State.cloudStatePath(dataDir));
      }
      if (remote.corruptOnPoll) writeFileSync(path, "{broken");
      if (remote.replaceOnPoll)
        writeFileSync(path, JSON.stringify({ ...approved, server: "https://second.test" }));
      return json({ status: "approved", ...approved });
    }
    if (route.endsWith("/heartbeat"))
      return json({ environmentId: environment.id, status: "online", nextHeartbeatSeconds: 30 });
    if (route === "/v1/environments")
      return json({ environments: remote.linked ? [environment] : [] });
    if (call.method === "DELETE" && route === "/v1/environments/env_1") {
      remote.credentialsAtDelete = existsSync(path);
      if (remote.rejectUserDelete && call.authorization !== "Bearer " + approved.machineToken)
        return json({}, 401);
      if (remote.replaceOnRevoke)
        writeFileSync(
          path,
          JSON.stringify({ ...approved, server: CLOUD_URL, machineToken: "replaced-token" }),
        );
      remote.linked = false;
      return new Response(null, { status: 204 });
    }

    return standardHandler(call);
  });
  const calls = (suffix: string) => fake.calls.filter((call) => call.url.endsWith(suffix));
  const run = (
    test: (service: Cloud.CloudSyncService["Service"]) => Effect.Effect<void, unknown>,
    credsPath: string | null = path,
    heartbeat = false,
  ) => {
    const changed = makeCredsSignal();
    const signal = {
      ...changed,
      notify: () => {
        if (remote.replaceOnDelete && !existsSync(path))
          writeFileSync(path, JSON.stringify({ ...approved, server: "https://second.test" }));
        changed.notify();
      },
    };
    const options = { credsPath, signal, fetch: fake.fetch, reachabilityUrl: "https://box.test/" };
    const config = ServerConfig.layer({
      dataDir,
      dbPath: ":memory:",
      cloud: { url: remote.url },
      version: "0.2.0",
    });
    const cloud = Cloud.layer({ ...options, startupRetryMs, now: () => new Date(when) }).pipe(
      Layer.provide(State.layer),
    );
    const layers = heartbeat
      ? Layer.merge(cloud, Heartbeat.layer(options).pipe(Layer.provide(makeFakeUpdates().layer)))
      : cloud;

    return Effect.runPromise(
      Effect.flatMap(Cloud.CloudSyncService, test).pipe(
        Effect.provide(layers),
        Effect.provide(config),
      ),
    );
  };

  const login = (service: Cloud.CloudSyncService["Service"]) =>
    service.signInWithPassword(password).pipe(Effect.andThen(settled));
  const untilPaired = waitFor(() => existsSync(path));

  const expire = async () => {
    await run(login);
    remote.fail = "/auth/me";
    remote.status = 401;
    await run(() => waitFor(() => !state().session));
    remote.fail = "";
    remote.status = 503;
  };

  return {
    expire,
    history: fake.calls,
    remote,
    path,
    calls,
    state,
    run,
    login,
    untilPaired,
  };
};
