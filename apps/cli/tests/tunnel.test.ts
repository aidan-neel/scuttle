import { expect, test } from "bun:test";
import { runCli } from "../src/cli.ts";
import { creds, json, makeHarness, saveCreds } from "./harness.ts";

test("connect reports a configured reachability URL and uses the paired server for the tunnel", async () => {
  const opened = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  const requests: string[] = [];
  const cloud = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request, server) {
      requests.push(new URL(request.url).pathname, request.headers.get("authorization") ?? "");
      if (server.upgrade(request)) return;
      return new Response(null, { status: 400 });
    },
    websocket: {
      open() {
        opened.resolve();
      },
      close() {
        closed.resolve();
      },
      message() {},
    },
  });

  const h = makeHarness(
    (call) =>
      call.url.endsWith("/api/health")
        ? json(200, {
            status: "ok",
            service: "scuttle-server",
            version: "test",
            uptimeMs: 1,
            databaseReady: true,
            timestamp: "now",
          })
        : json(200, { environmentId: "env_abc", status: "online", nextHeartbeatSeconds: 30 }),
    { env: { SCUTTLE_REACHABILITY_URL: "https://mobile.test/" } },
  );
  saveCreds(h, { ...creds, server: cloud.url.origin });
  h.deps.sleep = async () => {
    await opened.promise;
    h.controller.abort();
  };

  try {
    expect(await runCli(["connect", "--local-url", "http://127.0.0.1:12345"], h.deps)).toBe(0);
    await closed.promise;
    expect(h.calls[1]?.body).toMatchObject({ reachability: "https://mobile.test" });
    expect(requests).toEqual(["/v1/environments/env_abc/tunnel", `Bearer ${creds.machineToken}`]);
  } finally {
    await cloud.stop(true);
  }
});

test("connect reports a LAN listener with its port unless advertising is disabled", async () => {
  for (const disabled of [false, true]) {
    const h = makeHarness(
      (call) => (call.url.endsWith("/api/health") ? json(200) : json(401, { error: "revoked" })),
      { env: disabled ? { SCUTTLE_REACHABILITY_URL: "off" } : {} },
    );
    saveCreds(h);
    expect(await runCli(["connect", "--local-url", "http://192.168.1.7:5199"], h.deps)).toBe(1);
    if (disabled) expect(h.calls[1]?.body).not.toHaveProperty("reachability");
    else expect(h.calls[1]?.body).toMatchObject({ reachability: "http://192.168.1.7:5199" });
  }
});
