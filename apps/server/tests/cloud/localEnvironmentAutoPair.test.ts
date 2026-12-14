import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { join } from "node:path";
import { CloudUserId } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { readMachineCreds } from "../../src/cloud/machineCreds.ts";
import { CLOUD_URL, PASSWORD_USER, SESSION_TOKEN, USER } from "./cloudHarness.ts";
import {
  when,
  environment,
  approved,
  pollSecret,
  code,
  waitFor,
  setup,
  settled,
} from "./localEnvironmentAutoPairHarness.ts";

describe("local environment registration", () => {
  for (const accountLogin of [USER.login, undefined, " "]) {
    it("preserves an unowned pairing with login " + String(accountLogin), async () => {
      const { run, login, path, calls } = setup();
      writeFileSync(path, JSON.stringify({ ...approved, server: CLOUD_URL, accountLogin }));
      await run(login);
      expect(calls("/pair/start")).toHaveLength(0);
      expect(readMachineCreds(path)?.accountLogin).toBe(accountLogin);
      if (accountLogin === USER.login) expect(calls("/environments")).toHaveLength(0);
    });
  }

  it("revokes the previous account before logout even when replacement fails", async () => {
    const { run, login, path, remote, history, state } = setup([]);
    await run((service) =>
      Effect.gen(function* () {
        yield* login(service);
        remote.fail = "/pair/start";
        yield* service.startSignIn();
        yield* service.pollSignIn();
        yield* settled;
      }),
    );

    const routes = history.slice(-4).map((call) => new URL(call.url).pathname);
    expect(routes).toEqual([
      "/v1/environments/env_1",
      "/v1/auth/logout",
      "/v1/auth/me",
      "/v1/environments/pair/start",
    ]);
    expect(history.at(-4)?.authorization).toBe("Bearer " + SESSION_TOKEN + "-1");
    expect(state().session?.user.id).toBe(CloudUserId.make(USER.id));
    expect(remote.linked).toBe(false);
    expect(existsSync(path)).toBe(false);
  });

  it("clears expired credentials before a different account signs in", async () => {
    const { run, login, path, remote, state, calls } = setup();
    await run(login);
    remote.fail = "/auth/me";
    remote.status = 401;
    await run(() => waitFor(() => !state().session));
    expect(existsSync(path)).toBe(false);
    expect(state().autoPair).toBeUndefined();

    remote.fail = "";
    await run((service) =>
      Effect.gen(function* () {
        yield* service.startSignIn();
        yield* service.pollSignIn();
        yield* settled;
        yield* waitFor(() => state().autoPair?.accountId === USER.id);
      }),
    );
    expect(calls("/pair/start")).toHaveLength(2);
    expect(existsSync(path)).toBe(true);
  });

  it("replaces another account's recorded pairing after its session disappeared", async () => {
    const { run, login, forgetSession, state, calls } = setup();
    await run(login);
    await Effect.runPromise(forgetSession());
    await run((service) =>
      Effect.gen(function* () {
        yield* service.startSignIn();
        yield* service.pollSignIn();
        yield* waitFor(() => state().autoPair?.accountId === USER.id);
      }),
    );
    expect(calls("/pair/start")).toHaveLength(2);
  });

  it("revokes a still-linked environment after offline CLI unpair", async () => {
    const { run, login, path, remote, state, calls } = setup();
    await run(login);
    rmSync(path);
    await run(() => waitFor(() => state().autoPair?.environmentId === null || existsSync(path)));
    expect(calls("/env_1")[0]?.method).toBe("DELETE");
    expect(remote.linked).toBe(false);
    expect(state().autoPair?.environmentId).toBeNull();
    expect(calls("/pair/start")).toHaveLength(1);
    expect(existsSync(path)).toBe(false);
  });

  it("opts out when a same-account CLI pairing was removed remotely", async () => {
    const { run, login, path, state, calls } = setup();
    await run(login, null);
    writeFileSync(path, JSON.stringify({ ...approved, server: CLOUD_URL }));
    await run(() => waitFor(() => state().autoPair !== undefined));
    expect(state().autoPair?.environmentId).toBeNull();
    expect(existsSync(path)).toBe(false);
    expect(calls("/pair/start")).toHaveLength(0);
  });

  it("keeps the live pairing when the same account gets a new token", async () => {
    const { run, login, calls, state } = setup();
    await run((service) =>
      Effect.gen(function* () {
        yield* login(service);
        const token = state().session?.token;
        yield* login(service);
        expect(state().session?.token).not.toBe(token);
        expect(calls("/auth/logout")[0]?.authorization).toBe("Bearer " + token);
      }),
    );
    expect(calls("/env_1")).toHaveLength(0);
    expect(calls("/pair/start")).toHaveLength(1);
    expect(calls("/environments")).toHaveLength(1);
    expect(state().autoPair?.environmentId).toBe(environment.id);
  });

  it("preserves corrupt credentials without attempting registration", async () => {
    const { run, login, path, calls } = setup();
    writeFileSync(path, "{broken");
    await run(login);
    expect(readFileSync(path, "utf8")).toBe("{broken");
    expect(calls("/pair/start")).toHaveLength(0);
  });

  it("rolls back approval if cloud.json becomes unreadable during pairing", async () => {
    const { run, login, remote, path } = setup();
    remote.corruptOnPoll = true;
    await run(login);
    expect(readFileSync(path, "utf8")).toBe("{broken");
    expect(remote.linked).toBe(false);
  });

  it("returns from sign-in and cancels stalled registration on sign-out", async () => {
    const { run, remote, calls, state } = setup();
    remote.holdStart = true;
    await run((service) =>
      Effect.gen(function* () {
        yield* service.startSignIn();
        yield* service.pollSignIn();
        yield* settled;
        yield* waitFor(() => calls("/pair/start").length === 1);
        yield* service.signOut();
      }).pipe(Effect.timeout("1 second")),
    );
    expect(state().session).toBeUndefined();
  });

  it("persists CLI unpair across restarts until fresh login", async () => {
    const { run, login, path, remote, state, calls } = setup();
    await run(login);
    rmSync(path);
    remote.linked = false;
    await run(() => waitFor(() => state().autoPair?.environmentId === null || existsSync(path)));
    expect(state().autoPair?.environmentId).toBeNull();
    await run(() =>
      waitFor(() => calls("/auth/me").length === 3).pipe(Effect.andThen(Effect.sleep(10))),
    );
    expect(calls("/pair/start")).toHaveLength(1);
    await run(login);
    expect(existsSync(path)).toBe(true);
  });

  for (const mode of ["password", "device"]) {
    it("retries a 503 during fresh " + mode + " sign-in", async () => {
      const { run, login, remote, untilPaired, calls } = setup();
      remote.fail = "/pair/start";
      await run((service) =>
        Effect.gen(function* () {
          if (mode === "password") yield* login(service);
          else {
            yield* service.startSignIn();
            yield* service.pollSignIn();
            yield* settled;
          }
          remote.fail = "";
          yield* untilPaired;
        }),
      );
      expect(calls("/pair/start")).toHaveLength(2);
    });
  }

  it("re-registers a remotely removed pairing on fresh sign-in", async () => {
    const { run, login, remote, calls, path } = setup();
    await run((service) =>
      Effect.gen(function* () {
        yield* login(service);
        remote.linked = false;
        yield* login(service);
      }),
    );
    expect(calls("/pair/start")).toHaveLength(2);
    expect(existsSync(path)).toBe(true);
  });

  it("rolls back credentials and approval when ownership cannot be saved", async () => {
    const { run, login, remote, path, calls } = setup([]);
    remote.blockState = true;
    await run(login);
    expect(calls("/env_1")).toHaveLength(1);
    expect(remote.linked).toBe(false);
    expect(existsSync(path)).toBe(false);
  });

  it("clears the session on approval 401 and stops retrying", async () => {
    const { run, login, remote, state, calls } = setup();
    remote.fail = "/pair/approve";
    remote.status = 401;
    await run((service) => login(service).pipe(Effect.andThen(Effect.sleep(60))));
    expect(state().session).toBeUndefined();
    expect(calls("/pair/approve")).toHaveLength(1);
  });

  it("preserves previously owned credentials after changing Connect servers", async () => {
    const { run, login, remote, path, calls } = setup();
    await run(login);
    remote.url = "https://second.test";
    await run(login);
    expect(calls("/pair/start")).toHaveLength(1);
    expect(readMachineCreds(path)?.server).toBe(CLOUD_URL);
  });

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
        yield* settled;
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
      authorization: "Bearer " + SESSION_TOKEN + "-1",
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
    expect(calls("/environments")[0]?.authorization).toBe("Bearer " + SESSION_TOKEN + "-1");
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
        authorization: "Bearer " + SESSION_TOKEN + "-1",
      },
      { method: "POST", url: CLOUD_URL + "/v1/auth/logout" },
    ]);
    expect(remote.linked).toBe(false);
  });

  it("revokes approval when the credentials cannot be written", async () => {
    const { run, login, path, remote, calls } = setup();
    await run(login, join(path, "a".repeat(230)));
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

  for (const origin of ["startup", "fresh sign-in"]) {
    const attempts = { signOut: 1, signIn: 3, auth: 1, limit: 2 };
    for (const [stop, expected] of Object.entries(attempts)) {
      it("stops " + origin + " retries on " + stop, async () => {
        const { run, login, remote, calls } = setup([30]);
        if (origin === "startup") await run(login, null);
        remote.fail = "/pair/start";
        if (stop === "auth") remote.status = 401;

        await run((service) =>
          Effect.gen(function* () {
            if (origin === "startup") yield* waitFor(() => calls("/pair/start").length === 1);
            else yield* login(service);

            if (stop === "signOut") yield* service.signOut();
            if (stop === "signIn") yield* login(service);
            yield* Effect.sleep(80);
          }),
        );

        expect(calls("/pair/start")).toHaveLength(expected);
      });
    }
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
