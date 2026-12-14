import { describe, expect, it } from "bun:test";
import { existsSync, statSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { CloudUserId, EnvironmentId } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../../src/config.ts";
import * as Cloud from "../../src/cloud/CloudSyncService.ts";
import * as State from "../../src/cloud/cloudStateStore.ts";
import { makeCredsSignal, readMachineCreds } from "../../src/cloud/machineCreds.ts";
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
const when = "2026-12-06T00:00:00.000Z";
const password = {
  mode: "sign-in",
  email: PASSWORD_USER.email,
  password: "test-password",
} as const;
const environment = {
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
const approved = {
  environmentId: environment.id,
  environmentName: environment.name,
  machineToken: "machine-token-0123456789abcdef",
  accountLogin: USER.login,
};
const pollSecret = "poll-secret-0123456789abcdef";
const code = "K7QD-3MXH";

const waitFor = (ready: () => boolean) =>
  Effect.gen(function* () {
    while (!ready()) yield* Effect.yieldNow;
  }).pipe(Effect.timeout("2 seconds"));

const setup = (startupRetryMs = [10, 20]) => {
  const dataDir = dirs.make("scuttle-auto-pair-");
  const path = join(dataDir, "cloud.json");
  const state = () => State.makeStateStore(State.cloudStatePath(dataDir)).get();
  const remote = { linked: false, fail: "", status: 503, replaceOnPoll: false };
  const fake = makeFakeCloud((call) => {
    const route = new URL(call.url).pathname;
    if (remote.fail && route.endsWith(remote.fail)) return json({}, remote.status);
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
      if (remote.replaceOnPoll)
        writeFileSync(path, JSON.stringify({ ...approved, server: "https://second.test" }));
      return json({ status: "approved", ...approved });
    }
    if (route.endsWith("/heartbeat"))
      return json({ environmentId: environment.id, status: "online", nextHeartbeatSeconds: 30 });
    if (route === "/v1/environments")
      return json({ environments: remote.linked ? [environment] : [] });
    if (call.method === "DELETE" && route === "/v1/environments/env_1") {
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
    const signal = makeCredsSignal();
    const options = { credsPath, signal, fetch: fake.fetch, reachabilityUrl: "https://box.test/" };
    const config = ServerConfig.layer({
      dataDir,
      dbPath: ":memory:",
      cloud: { url: CLOUD_URL },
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
    service.signInWithPassword(password).pipe(Effect.asVoid);
  const untilPaired = waitFor(() => existsSync(path));

  return { history: fake.calls, remote, path, calls, state, run, login, untilPaired };
};

describe("local environment registration", () => {
  it("registers a saved account on startup and persists private CLI credentials", async () => {
    const { run, login, path, state, untilPaired, calls } = setup();
    await run(login, null);
    expect(existsSync(path)).toBe(false);
    expect(calls("/pair/start")).toHaveLength(0);
    expect(calls("/environments")).toHaveLength(0);

    await run(() => untilPaired);
    expect(readMachineCreds(path)).toEqual({ server: CLOUD_URL, ...approved, pairedAt: when });
    if (process.platform !== "win32") expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(state().autoPair).toEqual({
      server: CLOUD_URL,
      accountId: CloudUserId.make(PASSWORD_USER.id),
      environmentId: environment.id,
    });
  });

  it("pairs immediately after device approval and uses the session only for approval", async () => {
    const { run, calls, state } = setup();
    await run((service) =>
      Effect.gen(function* () {
        yield* service.startSignIn();
        expect(calls("/pair/start")).toHaveLength(0);
        yield* service.pollSignIn();
        expect(state().autoPair?.accountId).toBe(CloudUserId.make(USER.id));
      }),
    );

    expect(JSON.parse(calls("/pair/start")[0]?.body ?? "null")).toEqual({
      name: hostname(),
      hostname: hostname(),
      os: process.platform,
      arch: process.arch,
      scuttleVersion: "0.2.0",
      reachability: "https://box.test",
    });
    expect(calls("/pair/start")[0]?.authorization).toBeNull();
    expect(calls("/pair/approve")[0]).toMatchObject({
      authorization: "Bearer " + SESSION_TOKEN,
      body: JSON.stringify({ code }),
    });
    expect(calls("/pair/poll")[0]).toMatchObject({
      authorization: null,
      body: JSON.stringify({ pollSecret }),
    });
  });

  it("wakes a sleeping heartbeat after password sign-in and invalidates the list", async () => {
    const { run, calls, login, path } = setup();
    await run(
      (service) =>
        Effect.gen(function* () {
          yield* Effect.yieldNow;
          yield* login(service);
          expect(readMachineCreds(path)?.environmentId).toBe(environment.id);
          while (!calls("/heartbeat").length) yield* Effect.yieldNow;
          expect(calls("/heartbeat")[0]?.authorization).toBe("Bearer " + approved.machineToken);
          expect((yield* service.listEnvironments()).environments).toHaveLength(1);
          yield* service.removeEnvironment(environment.id);
          expect((yield* service.listEnvironments()).environments).toHaveLength(0);
        }).pipe(Effect.timeout("2 seconds")),
      path,
      true,
    );
  });

  it("keeps a normalized CLI pairing owned by the account even on logout", async () => {
    const { run, calls, login, remote, path } = setup();
    remote.linked = true;
    writeFileSync(path, JSON.stringify({ ...approved, server: CLOUD_URL + "/" }));
    await run((service) => login(service).pipe(Effect.andThen(service.signOut())));
    expect(calls("/environments")[0]?.authorization).toBe("Bearer " + SESSION_TOKEN);
    expect(calls("/pair/start")).toHaveLength(0);
    expect(existsSync(path)).toBe(true);
    expect(calls("/env_1")).toHaveLength(0);
  });

  it("replaces stale CLI credentials but respects remote removal until fresh sign-in", async () => {
    const { run, calls, login, path, remote, state } = setup();
    writeFileSync(
      path,
      JSON.stringify({ ...approved, server: CLOUD_URL, environmentId: "env_other" }),
    );
    await run(login);
    expect(readMachineCreds(path)?.environmentId).toBe(environment.id);
    remote.linked = false;
    await run(() =>
      waitFor(() => calls("/environments").length === 2).pipe(Effect.andThen(Effect.sleep(10))),
    );
    expect(existsSync(path)).toBe(false);
    expect(state().autoPair).toEqual({
      server: CLOUD_URL,
      accountId: CloudUserId.make(PASSWORD_USER.id),
      environmentId: null,
    });
    await run((service) =>
      Effect.gen(function* () {
        yield* waitFor(() => calls("/auth/me").length === 3);
        yield* Effect.sleep(10);
        expect(calls("/pair/start")).toHaveLength(1);
        yield* login(service);
      }),
    );
    expect(calls("/pair/start")).toHaveLength(2);
    expect(readMachineCreds(path)?.environmentId).toBe(environment.id);
  });

  it("preserves a manual pairing on another server at sign-in and startup", async () => {
    const { run, calls, login, path } = setup();
    writeFileSync(path, JSON.stringify({ ...approved, server: "https://second.test" }));
    await run(login);
    await run(() =>
      waitFor(() => calls("/auth/me").length === 2).pipe(Effect.andThen(Effect.sleep(10))),
    );
    expect(calls("/pair/start")).toHaveLength(0);
    expect(readMachineCreds(path)?.server).toBe("https://second.test");
  });

  it("preserves a manual pairing made while waiting for approval", async () => {
    const { run, login, path, remote } = setup();
    remote.replaceOnPoll = true;
    await run(login);
    expect(readMachineCreds(path)?.server).toBe("https://second.test");
    expect(remote.linked).toBe(false);
  });

  it("revokes the auto-paired machine before logging out", async () => {
    const { run, login, history, remote } = setup();
    await run((service) => login(service).pipe(Effect.andThen(service.signOut())));
    expect(history.slice(-2)).toMatchObject([
      {
        method: "DELETE",
        url: CLOUD_URL + "/v1/environments/env_1",
        authorization: "Bearer " + SESSION_TOKEN,
      },
      { method: "POST", url: CLOUD_URL + "/v1/auth/logout" },
    ]);
    expect(remote.linked).toBe(false);
  });

  it("revokes approval when the credentials cannot be written", async () => {
    const { run, login, path, remote, calls } = setup();
    writeFileSync(path, "blocked");
    await run(login, join(path, "cloud.json"));
    expect(calls("/env_1")).toHaveLength(1);
    expect(remote.linked).toBe(false);
  });

  it("retries a transient startup failure until Connect recovers", async () => {
    const { run, login, remote, calls, untilPaired } = setup();
    await run(login, null);
    remote.fail = "/pair/start";
    await run(() =>
      Effect.gen(function* () {
        yield* waitFor(() => calls("/pair/start").length === 1);
        remote.fail = "";
        yield* untilPaired;
      }),
    );
    expect(calls("/pair/start")).toHaveLength(2);
  });

  for (const stop of ["signOut", "signIn", "auth", "limit"]) {
    it("stops startup retries on " + stop, async () => {
      const { run, login, remote, calls } = setup([30]);
      await run(login, null);
      remote.fail = "/pair/start";
      if (stop === "auth") remote.status = 401;
      await run((service) =>
        Effect.gen(function* () {
          yield* waitFor(() => calls("/pair/start").length === 1);
          if (stop === "signOut") yield* service.signOut();
          if (stop === "signIn") yield* login(service);
          yield* Effect.sleep(80);
        }),
      );
      expect(calls("/pair/start")).toHaveLength(stop === "signIn" || stop === "limit" ? 2 : 1);
    });
  }

  it("serializes simultaneous sign-ins and startup without duplicate environments", async () => {
    const { run, calls, login } = setup();
    await run(login, null);
    await run((service) =>
      Effect.all([login(service), login(service)], { concurrency: "unbounded", discard: true }),
    );
    expect(calls("/pair/start")).toHaveLength(1);
  });

  it("preserves a manual replacement on a different server during sign-out", async () => {
    const { run, login, path } = setup();
    await run((service) =>
      Effect.gen(function* () {
        yield* login(service);
        writeFileSync(path, JSON.stringify({ ...approved, server: "https://second.test" }));
        yield* service.signOut();
      }),
    );
    expect(readMachineCreds(path)?.server).toBe("https://second.test");
  });

  it("leaves existing credentials alone if ownership cannot be checked", async () => {
    const { run, calls, login, path, remote } = setup();
    remote.fail = "/environments";
    writeFileSync(path, JSON.stringify({ ...approved, server: CLOUD_URL, accountLogin: "manual" }));
    await run(login);
    expect(readMachineCreds(path)?.accountLogin).toBe("manual");
    expect(calls("/pair/start")).toHaveLength(0);
  });

  it("honors local removal across restart until another sign-in", async () => {
    const { run, calls, login, path, state } = setup();
    await run((service) =>
      login(service).pipe(Effect.andThen(service.removeEnvironment(environment.id))),
    );
    expect(existsSync(path)).toBe(false);
    expect(state().autoPair?.environmentId).toBeNull();
    await run((service) =>
      Effect.gen(function* () {
        yield* service.removeEnvironment("env_1");
        expect(calls("/pair/start")).toHaveLength(1);
        yield* login(service);
        expect(existsSync(path)).toBe(true);
      }),
    );
    expect(calls("/pair/start")).toHaveLength(2);
  });

  for (const action of ["signOut", "deleteAccount"] as const) {
    it(action + " clears only auto-paired credentials", async () => {
      const { run, login, path, state } = setup();
      await run((service) => login(service).pipe(Effect.andThen(service[action]())));
      expect(existsSync(path)).toBe(false);
      expect(state().autoPair).toBeUndefined();
      expect(state().session).toBeUndefined();
    });
  }

  for (const route of ["/pair/start", "/pair/approve", "/pair/poll"]) {
    it("keeps the session when Connect fails at " + route, async () => {
      const { run, login, path, state, remote, calls } = setup();
      remote.fail = route;
      await run(login);
      expect(calls("/env_1")).toHaveLength(route === "/pair/poll" ? 1 : 0);
      expect(remote.linked).toBe(false);
      expect(state().session?.user.id).toBe(CloudUserId.make(PASSWORD_USER.id));
      expect(existsSync(path)).toBe(false);
    });
  }
});
