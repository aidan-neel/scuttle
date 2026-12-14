import { describe, expect, it } from "bun:test";
import * as Effect from "effect/Effect";
import { setup, settled, waitFor } from "./localEnvironmentAutoPairHarness.ts";

describe("local environment retries", () => {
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
});
