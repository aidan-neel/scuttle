import { describe, expect, it } from "bun:test";
import { EnvironmentList } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { CloudSignedOutError } from "../../src/cloud/cloudErrors.ts";
import { makeEnvironmentListCache } from "../../src/cloud/environmentListCache.ts";
import { call, json, makeFakeCloud, runCloudApp, signIn, standardHandler } from "./cloudHarness.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const dirs = useTempDirs();

const listOf = (names: ReadonlyArray<string>): EnvironmentList =>
  Schema.decodeUnknownSync(EnvironmentList)({
    environments: names.map((name) => ({
      id: `env_${name}`,
      name,
      hostname: `${name}.local`,
      os: "linux",
      arch: "x64",
      scuttleVersion: "0.2.0",
      status: "online",
      localServer: "up",
      lastSeenAt: null,
      createdAt: "2026-12-06T00:00:00Z",
    })),
  });

const harness = (initialToken: string | null = "token-a") => {
  const clock = { at: 1_000_000 };
  const state = { token: initialToken, requests: 0, names: ["one"] };
  const cache = makeEnvironmentListCache({
    request: Effect.suspend(() => {
      state.requests += 1;
      return state.token === null
        ? Effect.fail(new CloudSignedOutError())
        : Effect.succeed(listOf(state.names));
    }),
    activeToken: () => state.token,
    now: () => new Date(clock.at),
  });

  return { clock, state, cache };
};

const names = (list: EnvironmentList) => list.environments.map((environment) => environment.name);

describe("environment list cache", () => {
  it("serves a second read inside the TTL without another request", async () => {
    const { state, cache } = harness();

    await Effect.runPromise(cache.list);
    const second = await Effect.runPromise(cache.list);

    expect(names(second)).toEqual(["one"]);
    expect(state.requests).toBe(1);
  });

  it("asks again once the TTL passes", async () => {
    const { clock, state, cache } = harness();

    await Effect.runPromise(cache.list);
    clock.at += 15_001;
    state.names = ["two"];
    const refreshed = await Effect.runPromise(cache.list);

    expect(names(refreshed)).toEqual(["two"]);
    expect(state.requests).toBe(2);
  });

  it("joins concurrent reads onto one request", async () => {
    const { state, cache } = harness();

    const lists = await Effect.runPromise(Effect.all([cache.list, cache.list, cache.list]));

    expect(lists.map(names)).toEqual([["one"], ["one"], ["one"]]);
    expect(state.requests).toBe(1);
  });

  it("asks again after forget so a changed machine list never shows stale", async () => {
    const { state, cache } = harness();

    await Effect.runPromise(cache.list);
    state.names = [];
    cache.forget();
    const after = await Effect.runPromise(cache.list);

    expect(names(after)).toEqual([]);
    expect(state.requests).toBe(2);
  });

  it("does not cache a read that finishes after forget", async () => {
    const gate = Deferred.makeUnsafe<void>();
    const state = { requests: 0 };
    const cache = makeEnvironmentListCache({
      request: Effect.gen(function* () {
        state.requests += 1;
        yield* Deferred.await(gate);

        return listOf(["old"]);
      }),
      activeToken: () => "token-a",
      now: () => new Date(0),
    });

    const pending = Effect.runPromise(cache.list);
    cache.forget();
    await Effect.runPromise(Deferred.succeed(gate, undefined));
    await pending;
    await Effect.runPromise(cache.list);

    expect(state.requests).toBe(2);
  });

  it("keeps a list from another account out of the new account's reads", async () => {
    const { state, cache } = harness("token-a");

    await Effect.runPromise(cache.list);
    state.token = "token-b";
    state.names = ["other"];
    const other = await Effect.runPromise(cache.list);

    expect(names(other)).toEqual(["other"]);
    expect(state.requests).toBe(2);
  });

  it("fails signed out without caching while no session is active", async () => {
    const { state, cache } = harness(null);

    const first = await Effect.runPromise(Effect.flip(cache.list));
    const second = await Effect.runPromise(Effect.flip(cache.list));

    expect(first._tag).toBe("CloudSignedOutError");
    expect(second._tag).toBe("CloudSignedOutError");
    expect(state.requests).toBe(2);
  });

  it("does not cache a failed request", async () => {
    const state = { requests: 0, fail: true };
    const cache = makeEnvironmentListCache({
      request: Effect.suspend(() => {
        state.requests += 1;
        return state.fail ? Effect.fail(new CloudSignedOutError()) : Effect.succeed(listOf(["ok"]));
      }),
      activeToken: () => "token-a",
      now: () => new Date(0),
    });

    await Effect.runPromise(Effect.flip(cache.list));
    state.fail = false;
    const recovered = await Effect.runPromise(cache.list);

    expect(names(recovered)).toEqual(["ok"]);
    expect(state.requests).toBe(2);
  });
});

describe("environment list through the cloud routes", () => {
  const environmentCalls = (fake: ReturnType<typeof makeFakeCloud>) =>
    fake.calls.filter((entry) => entry.method === "GET" && entry.url.endsWith("/v1/environments"));

  it("reuses the list, then refetches after a machine is removed and after sign-out and sign-in", async () => {
    const fake = makeFakeCloud();

    await runCloudApp({ dataDir: dirs.make("scuttle-cloud-"), fake }, () =>
      Effect.gen(function* () {
        yield* signIn;
        fake.setHandler((entry) =>
          entry.method === "DELETE" ? new Response(null, { status: 204 }) : json(listOf(["one"])),
        );

        yield* call("GET", "/api/cloud/environments");
        yield* call("GET", "/api/cloud/environments");
        expect(environmentCalls(fake)).toHaveLength(1);

        yield* call("DELETE", "/api/cloud/environments/env_one");
        yield* call("GET", "/api/cloud/environments");
        expect(environmentCalls(fake)).toHaveLength(2);

        yield* call("POST", "/api/cloud/signout");
        const signedOut = yield* call("GET", "/api/cloud/environments");
        expect(signedOut.status).toBe(401);
        expect(environmentCalls(fake)).toHaveLength(2);

        fake.setHandler((entry) =>
          new URL(entry.url).pathname === "/v1/environments"
            ? json(listOf(["fresh"]))
            : standardHandler(entry),
        );
        yield* signIn;
        const fresh = yield* call("GET", "/api/cloud/environments");
        expect(fresh.body).toEqual(listOf(["fresh"]));
      }),
    );
  });
});
