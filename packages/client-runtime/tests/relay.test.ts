import { expect, test } from "bun:test";
import * as Effect from "effect/Effect";
import { createScuttleApiClient } from "../src/api.ts";
import { fetchServerHealth } from "../src/connection.ts";
import { createWsSupervisor } from "../src/wsClient.ts";

test("authenticated relay requests retain the prefix and never change direct clients", async () => {
  const seen: Array<[string, string | null, string | null]> = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request) {
      const path = new URL(request.url).pathname;
      seen.push([path, request.headers.get("authorization"), request.headers.get("x-test")]);
      if (path.endsWith("/health"))
        return Response.json({
          status: "ok",
          service: "scuttle",
          version: "test",
          uptimeMs: 1,
          databaseReady: true,
          timestamp: "now",
        });
      return request.method === "DELETE" ? new Response(null, { status: 204 }) : Response.json([]);
    },
  });

  try {
    const base = server.url.origin + "/proxy";
    const options = { authToken: "session", headers: { "X-Test": "ok" } };
    const api = createScuttleApiClient(base, options);
    await api.listSkills();
    await api.deleteProject("a");
    await Effect.runPromise(fetchServerHealth(base, options));
    await createScuttleApiClient(server.url.origin).listSkills();

    expect(seen).toEqual([
      ["/proxy/api/skills", "Bearer session", "ok"],
      ["/proxy/api/projects/a", "Bearer session", "ok"],
      ["/proxy/api/health", "Bearer session", "ok"],
      ["/api/skills", null, null],
    ]);
  } finally {
    await server.stop(true);
  }
});

test("socket supervisor retries ticket failures and obtains a fresh ticket after a close", async () => {
  const seen: string[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request, bun) {
      seen.push(new URL(request.url).search);
      if (bun.upgrade(request)) return;
      return new Response(null, { status: 400 });
    },
    websocket: {
      open(ws) {
        if (seen.length === 1) ws.close();
      },
      message() {},
    },
  });
  let count = 0;
  const done = Promise.withResolvers<void>();
  const supervisor = createWsSupervisor({
    resolveWsUrl: async () => {
      count++;
      if (count === 1) throw new Error("temporarily offline");
      return `ws://127.0.0.1:${server.port}/ws?ticket=${count}`;
    },
    onOpen: ({ isReconnect }) => {
      if (isReconnect) done.resolve();
    },
  });

  try {
    await done.promise;
    expect(seen).toEqual(["?ticket=2", "?ticket=3"]);
  } finally {
    supervisor.close();
    await server.stop(true);
  }
});
