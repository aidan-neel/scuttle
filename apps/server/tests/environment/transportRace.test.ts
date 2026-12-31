import { describe, expect, it } from "bun:test";
import { type EnvironmentConnection, RELAY_BODY_LIMIT, RpcRequest } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { makeAppLayer } from "../../src/appLayer.ts";
import type { CloudFetch } from "../../src/cloud/cloudClient.ts";
import { cloudStatePath, makeStateStore } from "../../src/cloud/cloudStateStore.ts";
import { CloudSyncService } from "../../src/cloud/CloudSyncService.ts";
import { defaultServerConfig } from "../../src/config.ts";
import { EnvironmentTransport } from "../../src/services/environment/remote/EnvironmentTransport.ts";
import { makeRemoteAccess } from "../../src/services/environment/remote/remoteAccess.ts";
import type { RemoteSocketFactory } from "../../src/services/environment/remote/remoteSocket.ts";
import {
  DIRECT_NEGATIVE_CACHE_MS,
  makeTransportRace,
} from "../../src/services/environment/remote/transportRace.ts";
import { CLOUD_URL, makeFakeCloud, SESSION_TOKEN, standardHandler } from "../cloud/cloudHarness.ts";
import { useTempDirs } from "../support/tempDirs.ts";
import { waitUntil } from "../support/wait.ts";
import { aId, bId, linkedEnvironment, setSession } from "./twoServerHarness.ts";

const dirs = useTempDirs();
const direct = "http://100.64.0.4:4310";
const relay = `${CLOUD_URL}/v1/environments/${bId}/proxy`;
const peer = { ...linkedEnvironment(bId), reachability: direct };
const health = (id = bId) =>
  Response.json({
    status: "ok",
    service: "scuttle",
    version: "0.7.2",
    uptimeMs: 1,
    databaseReady: true,
    timestamp: new Date().toISOString(),
    linkedEnvironment: { id, name: "test" },
  });

const session = async () => {
  const dataDir = dirs.make("scuttle-remote-");
  await Effect.runPromise(setSession(CLOUD_URL, dataDir));

  return defaultServerConfig({ dataDir, dbPath: ":memory:", cloud: { url: CLOUD_URL } });
};

const app = async (
  remoteFetch: CloudFetch,
  reachability: string | null,
  remoteSocketFactory?: RemoteSocketFactory,
) => {
  const fake = makeFakeCloud((call) => {
    if (call.url.endsWith("/v1/environments"))
      return Response.json({ environments: [{ ...peer, reachability }] });

    return standardHandler(call);
  });

  return makeAppLayer(await session(), undefined, undefined, undefined, {
    cloudFetch: fake.fetch,
    remoteFetch,
    remoteSocketFactory,
    resolveAddresses: async () => ["10.11.12.13"],
  });
};

describe("remote transport", () => {
  it("rejects the wrong direct identity, caches the miss, and never sends the bearer to a direct probe", async () => {
    const config = await session();
    const store = makeStateStore(cloudStatePath(config.dataDir));
    const access = makeRemoteAccess(store, config);
    expect(access.selfEnvironmentId()).toBeNull();
    expect(access.signRelayHeaders(direct).has("authorization")).toBeFalse();
    expect(access.signRelayHeaders(CLOUD_URL + ".invalid").has("authorization")).toBeFalse();
    const calls: Array<{ url: string; auth: string | null; method?: string; redirect?: string }> =
      [];
    let now = 100;
    let identity = aId;
    const race = makeTransportRace({
      access,
      now: () => now,
      fetch: async (url, init) => {
        calls.push({
          url,
          auth: new Headers(init.headers).get("authorization"),
          method: init.method ?? "",
          redirect: init.redirect ?? "",
        });

        return url.startsWith(direct) ? health(identity) : health();
      },
    });

    expect((await Effect.runPromise(race(peer))).route).toBe("relay");
    identity = bId;
    now += DIRECT_NEGATIVE_CACHE_MS - 1;
    expect((await Effect.runPromise(race(peer))).route).toBe("relay");
    now++;
    expect((await Effect.runPromise(race(peer))).route).toBe("direct");

    const probes = calls.filter((call) => call.url.startsWith(direct));
    expect(probes).toHaveLength(2);
    expect(calls.some((call) => call.url.startsWith(relay))).toBeTrue();
    for (const { url, auth, method, redirect } of calls) {
      expect(method).toBe("GET");
      expect(redirect).toBe("manual");
      expect(url.endsWith("/api/health")).toBeTrue();
      expect(auth).toBe(url.startsWith(relay) ? `Bearer ${SESSION_TOKEN}` : null);
    }
  });

  it("pins the direct health check and request to the validated DNS address with the original authority", async () => {
    const calls: Array<{ url: string; host: string | null }> = [];
    const layer = await app(async (url, init) => {
      if (url.startsWith(relay)) return new Response(null, { status: 503 });
      calls.push({ url, host: new Headers(init.headers).get("host") });

      return health();
    }, "https://host.test:4310/base");

    await Effect.runPromise(
      Effect.gen(function* () {
        const transport = yield* EnvironmentTransport;
        yield* transport.request(bId, { method: "GET", path: "/api/task" });
      }).pipe(Effect.provide(layer)),
    );

    expect(calls).toEqual([
      { url: "https://10.11.12.13:4310/base/api/health", host: "host.test:4310" },
      { url: "https://10.11.12.13:4310/base/api/task", host: "host.test:4310" },
    ]);
  });

  it("uses the checked direct address for WS, subscribes after open and closes on scope disposal", async () => {
    const messages: RpcRequest[] = [];
    let closed = false;
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch(request, server) {
        if (server.upgrade(request)) return;
        return new Response(null, { status: 400 });
      },
      websocket: {
        message(_ws, data) {
          messages.push(
            Schema.decodeUnknownSync(Schema.fromJsonString(RpcRequest))(data.toString()),
          );
        },
        close() {
          closed = true;
        },
      },
    });
    const urls: string[] = [];
    const layer = await app(
      async (url) => (url.startsWith(relay) ? new Response(null, { status: 503 }) : health()),
      "https://host.test:4310/base",
      (url, options) => {
        urls.push(url);
        if (
          options?.headers.get("host") !== "host.test:4310" ||
          options.tls?.serverName !== "host.test"
        ) {
          throw new Error("Missing direct authority");
        }

        return new WebSocket(`ws://127.0.0.1:${server.port}/ws`);
      },
    );

    try {
      await Effect.runPromise(
        Effect.gen(function* () {
          const transport = yield* EnvironmentTransport;
          yield* transport.subscribe(bId, { filter: { kind: "workers", threadIds: [] } });
          yield* Effect.promise(() => waitUntil(() => messages.length > 0));
          expect(messages[0]).toMatchObject({
            kind: "subscribe",
            filter: { kind: "workers", threadIds: [] },
          });
          expect(urls).toEqual(["wss://10.11.12.13:4310/base/ws"]);
        }).pipe(Effect.provide(layer)),
      );
      await waitUntil(() => closed);
    } finally {
      await server.stop(true);
    }
  });

  it("cancels a stalled direct probe once the relay wins", async () => {
    const config = await session();
    const access = makeRemoteAccess(makeStateStore(cloudStatePath(config.dataDir)), config);
    let aborted = false;
    const race = makeTransportRace({
      access,
      fetch: async (url, init) => {
        if (url.startsWith(relay)) return health();

        return new Promise<Response>((_, reject) => {
          init.signal?.addEventListener("abort", () => {
            aborted = true;
            reject(new Error("aborted"));
          });
        });
      },
    });

    expect((await Effect.runPromise(race(peer))).route).toBe("relay");
    expect(aborted).toBeTrue();
  });

  it.each([
    { name: "ordinary", options: {}, attempts: 1 },
    { name: "explicitly idempotent", options: { idempotent: true }, attempts: 2 },
    { name: "request-ID backed", options: { requestId: "unique" }, attempts: 2 },
  ])(
    "makes $attempts attempt(s) after a disconnect for POSTs marked $name",
    async ({ options, attempts }) => {
      const posts: Array<{ url: string; auth: string | null; redirect: string | undefined }> = [];
      const layer = await app(async (url, init) => {
        if (init.method === "GET" && url.endsWith("/api/health")) return health();
        posts.push({
          url,
          auth: new Headers(init.headers).get("authorization"),
          redirect: init.redirect,
        });
        if (url.startsWith(direct)) throw new Error("Connection dropped");

        return Response.json({ ok: true });
      }, direct);

      const result = await Effect.runPromise(
        Effect.gen(function* () {
          const transport = yield* EnvironmentTransport;

          return yield* transport
            .request(bId, {
              method: "POST",
              path: "/api/task",
              body: { task: 1 },
              headers: { authorization: "remove me" },
              ...options,
            })
            .pipe(Effect.result);
        }).pipe(Effect.provide(layer)),
      );

      expect(result._tag).toBe(attempts === 1 ? "Failure" : "Success");
      expect(posts).toHaveLength(attempts);
      expect(posts[0]).toEqual({ url: direct + "/api/task", auth: null, redirect: "manual" });
      if (attempts === 2)
        expect(posts[1]).toEqual({
          url: relay + "/api/task",
          auth: `Bearer ${SESSION_TOKEN}`,
          redirect: "manual",
        });
    },
  );

  it("marks a refusal that follows an unanswered attempt as retried", async () => {
    const layer = await app(async (url, init) => {
      if (init.method === "GET" && url.endsWith("/api/health")) return health();
      if (url.startsWith(direct)) throw new Error("Connection dropped");

      return new Response(null, { status: 429 });
    }, direct);

    const error = await Effect.runPromise(
      Effect.gen(function* () {
        const transport = yield* EnvironmentTransport;

        return yield* transport
          .request(bId, { method: "POST", path: "/api/task", body: {}, requestId: "unique" })
          .pipe(Effect.flip);
      }).pipe(Effect.provide(layer)),
    );

    expect(error).toMatchObject({ reason: "rejected", status: 429, retried: true });
  });

  it.each([200, 401, 503])(
    "clears the session after a proxy 401 only when /me rejects it (status %i)",
    async (status) => {
      let confirmations = 0;
      const layer = await app(async (url, init) => {
        if (url.endsWith("/api/health")) return health();
        if (url === CLOUD_URL + "/v1/auth/me") {
          if (new Headers(init.headers).get("authorization") === `Bearer ${SESSION_TOKEN}`)
            confirmations++;

          return new Response(null, { status });
        }

        return new Response(null, { status: 401 });
      }, null);

      await Effect.runPromise(
        Effect.gen(function* () {
          const transport = yield* EnvironmentTransport;
          const error = yield* transport
            .request(bId, { method: "GET", path: "/api/task" })
            .pipe(Effect.flip);
          expect(error.reason).toBe(status === 401 ? "signed-out" : "rejected");
          const cloud = yield* CloudSyncService;
          expect((yield* cloud.status()).account.kind).toBe(
            status === 401 ? "signed-out" : "signed-in",
          );
          expect(confirmations).toBe(1);
        }).pipe(Effect.provide(layer)),
      );
    },
  );

  it("keeps the ticket URL out of socket failures even when the factory throws it", async () => {
    let ticketUsed = false;
    const layer = await app(
      async (url) =>
        url.endsWith("/ws-ticket")
          ? Response.json({
              ticket: "private-ticket",
              expiresAt: new Date(Date.now() + 60_000).toISOString(),
            })
          : health(),
      null,
      (url) => {
        ticketUsed = url.includes("?ticket=private-ticket");
        throw new Error(url);
      },
    );
    const states: EnvironmentConnection[] = [];

    await Effect.runPromise(
      Effect.gen(function* () {
        const transport = yield* EnvironmentTransport;
        const unsubscribe = yield* transport.subscribe(bId, {
          onStateChange: (state) => states.push(state),
        });
        yield* Effect.promise(() =>
          waitUntil(() => states.some((state) => state.kind === "unavailable")),
        );
        expect(yield* transport.connection(bId)).toMatchObject({
          kind: "unavailable",
          reason: "offline",
        });
        unsubscribe();
      }).pipe(Effect.provide(layer)),
    );

    expect(ticketUsed).toBeTrue();
    expect(JSON.stringify(states)).not.toContain("ticket");
  });

  it("rejects oversized responses, redirects and incompatible JSON without following a redirect", async () => {
    const layer = await app(async (url) => {
      if (url.endsWith("/api/health")) return health();
      if (url.endsWith("/api/large")) return new Response(new Uint8Array(RELAY_BODY_LIMIT + 1));
      if (url.endsWith("/api/moved")) return Response.redirect("https://untrusted.test");

      return Response.json(false);
    }, null);

    await Effect.runPromise(
      Effect.gen(function* () {
        const transport = yield* EnvironmentTransport;
        const error = (path: string) =>
          transport.call(bId, { method: "GET", path }, Schema.String).pipe(Effect.flip);
        expect((yield* error("/api/large")).reason).toBe("too-large");
        expect((yield* error("/api/moved")).status).toBe(302);
        expect((yield* error("/api/invalid")).reason).toBe("outdated");
        expect((yield* error("/api/../outside")).reason).toBe("rejected");
      }).pipe(Effect.provide(layer)),
    );
  });
});
