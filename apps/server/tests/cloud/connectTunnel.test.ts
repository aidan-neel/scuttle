import { expect, test } from "bun:test";
import { EnvironmentId, RelayFrame } from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { startTunnel } from "../../src/cloud/ConnectTunnel.ts";
import { reachability } from "../../src/cloud/reachability.ts";

const creds = {
  environmentId: EnvironmentId.make("env_box"),
  machineToken: "machine-test",
  environmentName: "box",
};

test("wildcard listeners prefer Tailscale, then LAN, without advertising loopback or a disabled address", () => {
  const all = () => ["127.0.0.1", "192.168.1.8", "100.63.9.1", "100.127.2.3"];
  expect(reachability("http://0.0.0.0:4310", undefined, all)).toBe("http://100.127.2.3:4310");
  expect(reachability("http://0.0.0.0:5001", undefined, () => ["100.128.1.2", "172.31.1.2"])).toBe(
    "http://172.31.1.2:5001",
  );
  expect(reachability("http://0.0.0.0:5001", undefined, () => [])).toBeUndefined();
  expect(reachability("http://127.0.0.1:4310", undefined, all)).toBeUndefined();
  expect(reachability("http://10.0.0.2:4310", "off")).toBeUndefined();
  expect(reachability("http://10.0.0.2:4310", "https://user@box")).toBeUndefined();
  expect(reachability("http://10.0.0.2:4310", "https://box/")).toBe("https://box");
  expect(reachability("http://10.0.0.2:4310/local/")).toBe("http://10.0.0.2:4310/local");
});

test("a machine never dials a nonlocal plaintext Connect server", () => {
  expect(
    startTunnel({ ...creds, server: "http://connect.test" }, "http://127.0.0.1:4310", () => null),
  ).toBeNull();
});

test("tunnel authenticates, proxies only local API paths, and queues early messages until the local socket opens", async () => {
  const seen: string[] = [];
  const closed = Promise.withResolvers<number>();
  const local = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request, server) {
      const url = new URL(request.url);
      if (url.pathname === "/local/ws" && server.upgrade(request)) return;
      seen.push(
        `${request.method} ${url.pathname}${url.search} ${request.headers.get("authorization")}`,
      );
      return new Response(request.body, { status: 201, headers: { "X-Result": "ok" } });
    },
    websocket: {
      message(ws, data) {
        ws.send(data);
      },
      close(_ws, code) {
        closed.resolve(code);
      },
    },
  });

  const received: RelayFrame[] = [];
  const done = Promise.withResolvers<void>();
  const decode = Schema.decodeUnknownSync(Schema.fromJsonString(RelayFrame));
  let auth = "";
  let path = "";
  const cloud = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request, server) {
      auth = request.headers.get("authorization") ?? "";
      path = new URL(request.url).pathname;
      if (server.upgrade(request)) return;
      return new Response(null, { status: 400 });
    },
    websocket: {
      open(ws) {
        const send = (frame: RelayFrame) => ws.send(JSON.stringify(frame));
        send({ t: "ping" });
        send({ t: "ws.open", sid: "s" });
        send({ t: "ws.msg", sid: "s", data: "{opaque" });
        send({
          t: "http.req",
          id: "a",
          method: "POST",
          path: "/api/attachments?x=1",
          headers: { Authorization: "not-forwarded" },
          bodyBase64: "AP8=",
        });
        send({ t: "http.req", id: "b", method: "GET", path: "/api/../outside", headers: {} });
      },
      message(ws, data) {
        received.push(decode(data.toString()));
        if (received.length === 4) {
          ws.send(JSON.stringify({ t: "ws.close", sid: "s", code: 4003 }));
          done.resolve();
        }
      },
    },
  });
  const stop = startTunnel(
    { ...creds, server: cloud.url.origin },
    `${local.url.origin}/local/`,
    () => "local-token",
  );

  try {
    await done.promise;
    expect(await closed.promise).toBe(4003);
    expect(auth).toBe("Bearer machine-test");
    expect(path).toBe("/v1/environments/env_box/tunnel");
    expect(seen).toEqual(["POST /local/api/attachments?x=1 Bearer local-token"]);
    expect(received).toContainEqual({ t: "pong" });
    expect(received).toContainEqual({ t: "ws.msg", sid: "s", data: "{opaque" });
    expect(received.find((frame) => frame.t === "http.res" && frame.id === "a")).toMatchObject({
      status: 201,
      bodyBase64: "AP8=",
      headers: { "x-result": "ok" },
    });
    expect(received.find((frame) => frame.t === "http.res" && frame.id === "b")).toMatchObject({
      status: 403,
    });
  } finally {
    stop?.();
    await cloud.stop(true);
    await local.stop(true);
  }
});

test("tunnel reconnects after an unexpected disconnect", async () => {
  let attempts = 0;
  const again = Promise.withResolvers<void>();
  const cloud = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(request, server) {
      if (server.upgrade(request)) return;
      return new Response(null, { status: 400 });
    },
    websocket: {
      open(ws) {
        attempts++;
        if (attempts === 1) ws.close(1012);
        else again.resolve();
      },
      message() {},
    },
  });
  const stop = startTunnel(
    { ...creds, server: cloud.url.origin },
    "http://127.0.0.1:4310",
    () => null,
    () => 0,
  );
  try {
    await again.promise;
    expect(attempts).toBe(2);
  } finally {
    stop?.();
    await cloud.stop(true);
  }
});
