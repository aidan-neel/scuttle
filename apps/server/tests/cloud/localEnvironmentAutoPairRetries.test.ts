import { describe, expect, it } from "bun:test";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import * as Effect from "effect/Effect";
import { CLOUD_URL, SESSION_TOKEN, USER } from "./cloudHarness.ts";
import {
  approved,
  environment,
  setup,
  settled,
  waitFor,
} from "./localEnvironmentAutoPairHarness.ts";

describe("local environment retries", () => {
  it("replaces a remotely removed pairing after a fresh login list retry", async () => {
    const { run, login, remote, state, calls } = setup([50]);
    await run((service) =>
      Effect.gen(function* () {
        yield* login(service);
        remote.linked = false;
        remote.fail = "/environments";
        yield* login(service);
        remote.fail = "";
        yield* waitFor(() => remote.linked || state().autoPair?.environmentId === null);
        yield* settled;
      }),
    );
    expect(calls("/environments")).toHaveLength(2);
    expect(calls("/pair/start")).toHaveLength(2);
    expect(state().autoPair?.environmentId).toBe(environment.id);
  });

  it("retries pair start after fresh login revoked an offline unpair", async () => {
    const { run, login, remote, path, untilPaired, calls } = setup([50]);
    await run((service) =>
      Effect.gen(function* () {
        yield* login(service);
        rmSync(path);
        remote.fail = "/pair/start";
        yield* login(service);
        remote.fail = "";
        yield* untilPaired;
      }),
    );
    expect(calls("/env_1")).toHaveLength(1);
    expect(calls("/pair/start")).toHaveLength(3);
  });

  for (const origin of ["startup", "fresh login"]) {
    it("honors manual CLI unpair during a " + origin + " list retry", async () => {
      const { run, login, remote, path, state, calls } = setup([50]);
      if (origin === "startup") await run(login, null);
      writeFileSync(path, JSON.stringify({ ...approved, server: CLOUD_URL }));
      remote.fail = "/environments";
      await run((service) =>
        Effect.gen(function* () {
          if (origin === "fresh login") yield* login(service);
          yield* waitFor(() => calls("/environments").length === 1);
          rmSync(path);
          remote.fail = "";
          yield* waitFor(() => state().autoPair !== undefined);
        }),
      );
      expect(state().autoPair?.environmentId).toBeNull();
      expect(calls("/pair/start")).toHaveLength(0);
      expect(existsSync(path)).toBe(false);
    });
  }

  it("records explicit removal immediately when credentials disappeared during backoff", async () => {
    const { run, login, remote, path, state, calls } = setup([50]);
    await run((service) =>
      Effect.gen(function* () {
        yield* login(service);
        remote.fail = "/environments";
        yield* login(service);
        expect(calls("/environments")).toHaveLength(1);
        rmSync(path);
        remote.fail = "";
        yield* service.removeEnvironment(environment.id);
        expect(state().autoPair?.environmentId).toBeNull();
        yield* Effect.sleep(100);
      }),
    );
    expect(calls("/env_1")).toHaveLength(1);
    expect(calls("/pair/start")).toHaveLength(1);
    expect(state().autoPair?.environmentId).toBeNull();
  });

  for (const action of ["signOut", "account switch", "deleteAccount"] as const) {
    it("clears ownership after offline unpair on " + action, async () => {
      const { run, login, remote, path, state, calls } = setup([]);
      await run((service) =>
        Effect.gen(function* () {
          yield* login(service);
          rmSync(path);
          if (action !== "account switch") return yield* service[action]();

          remote.fail = "/pair/start";
          yield* service.startSignIn();
          yield* service.pollSignIn();
          yield* settled;
        }),
      );
      if (action !== "deleteAccount") {
        expect(calls("/env_1")).toMatchObject([
          { method: "DELETE", authorization: "Bearer " + SESSION_TOKEN + "-1" },
        ]);
        expect(remote.linked).toBe(false);
      }
      expect(state().autoPair).toBeUndefined();
    });
  }

  it("retries registration after fresh login cleaned up stale credentials", async () => {
    const { run, login, remote, untilPaired, calls } = setup([50]);
    await run((service) =>
      Effect.gen(function* () {
        yield* login(service);
        remote.linked = false;
        remote.fail = "/pair/start";
        yield* login(service);
        remote.fail = "";
        yield* untilPaired;
      }),
    );
    expect(calls("/pair/start")).toHaveLength(3);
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

  it("clears autoPair on signOut even when cloud.json changes during revocation", async () => {
    const { run, login, remote, path, state } = setup();
    await run((service) =>
      Effect.gen(function* () {
        yield* login(service);
        remote.replaceOnRevoke = true;
        yield* service.signOut();
      }),
    );
    expect(remote.linked).toBe(false);
    expect(state().autoPair).toBeUndefined();
    expect(existsSync(path)).toBe(true);
    expect(JSON.parse(readFileSync(path, "utf8")).machineToken).toBe("replaced-token");
  });

  it("keeps revoking an offline CLI unpair across transient 503s before opting out", async () => {
    const { run, login, remote, path, state, calls } = setup([30, 30]);
    await run((service) =>
      Effect.gen(function* () {
        yield* login(service);
        remote.fail = "/environments";
        yield* login(service);
        rmSync(path);
        remote.fail = "/env_1";
        yield* waitFor(() => calls("/env_1").length === 1);
        expect(state().autoPair?.environmentId).toBe(environment.id);
        expect(remote.linked).toBe(true);
        remote.fail = "";
        yield* waitFor(() => state().autoPair?.environmentId === null);
      }),
    );
    expect(remote.linked).toBe(false);
    expect(state().autoPair?.environmentId).toBeNull();
    expect(calls("/pair/start")).toHaveLength(1);
  });

  it("revokes owned autoPair on signOut when a manual pairing replaced cloud.json", async () => {
    const { run, login, remote, path, state } = setup();
    await run((service) =>
      Effect.gen(function* () {
        yield* login(service);
        writeFileSync(
          path,
          JSON.stringify({
            ...approved,
            server: CLOUD_URL,
            environmentId: "env_2",
            machineToken: "manual-env-2-token",
          }),
        );
        yield* service.signOut();
      }),
    );
    expect(remote.linked).toBe(false);
    expect(state().autoPair).toBeUndefined();
    expect(JSON.parse(readFileSync(path, "utf8")).environmentId).toBe("env_2");
  });

  it("retains and revokes a failed rollback environment after 503 before retrying registration", async () => {
    const { run, login, remote, state, calls, untilPaired } = setup([30, 30]);
    remote.fail = "/pair/poll,/env_1";
    await run((service) =>
      Effect.gen(function* () {
        yield* login(service);
        yield* waitFor(() => state().autoPair?.environmentId === environment.id);
        expect(calls("/env_1")).toHaveLength(1);
        expect(remote.linked).toBe(true);
        remote.fail = "";
        yield* untilPaired;
      }),
    );
    expect(calls("/env_1")).toHaveLength(2);
    expect(calls("/pair/start")).toHaveLength(2);
    expect(state().autoPair?.environmentId).toBe(environment.id);
  });

  it("retries offline unpair revocation on 429 before opting out", async () => {
    const { run, login, remote, path, state, calls } = setup([30, 30]);
    await run((service) =>
      Effect.gen(function* () {
        yield* login(service);
        remote.fail = "/environments";
        yield* login(service);
        rmSync(path);
        remote.status = 429;
        remote.fail = "/env_1";
        yield* waitFor(() => calls("/env_1").length === 1);
        expect(state().autoPair?.environmentId).toBe(environment.id);
        remote.fail = "";
        yield* waitFor(() => state().autoPair?.environmentId === null);
      }),
    );
    expect(remote.linked).toBe(false);
    expect(state().autoPair?.environmentId).toBeNull();
  });

  it("retries expired-account revocation on 503 before replacing credentials", async () => {
    const { run, expire, remote, path, state, calls } = setup([30, 30]);
    await expire();
    remote.fail = "/env_1";
    await run((service) =>
      Effect.gen(function* () {
        yield* service.startSignIn();
        yield* service.pollSignIn();
        yield* waitFor(() => calls("/env_1").length === 1);
        expect(existsSync(path)).toBe(true);
        expect(remote.linked).toBe(true);
        remote.fail = "";
        yield* waitFor(() => state().autoPair?.accountId === USER.id);
      }),
    );
    expect(calls("/env_1").length).toBeGreaterThanOrEqual(2);
    expect(String(state().autoPair?.accountId)).toBe(USER.id);
    expect(state().autoPair?.environmentId).toBe(environment.id);
  });
});
