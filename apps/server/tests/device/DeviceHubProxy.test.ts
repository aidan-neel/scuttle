import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import type { Server } from "bun";
import * as Effect from "effect/Effect";
import { handleDeviceApiRequest, prepareHubSocket } from "../../src/deviceRoutes.ts";
import type { HubSocketRelay } from "../../src/services/device/DeviceHubProxy.ts";
import { DeviceService, DeviceServiceError } from "../../src/services/device/DeviceService.ts";

const HUB_TOKEN = "hub-secret-token";

interface SeenRequest {
  readonly method: string;
  readonly path: string;
  readonly search: string;
  readonly headers: Headers;
  readonly body: string;
}

const seen: Array<SeenRequest> = [];
const seenSocketHeaders: Array<Headers> = [];
let hub: Server<undefined>;
let proxy: Server<{ readonly relay: HubSocketRelay }>;
let hubRunning = true;

const avccStream = () =>
  new ReadableStream<Uint8Array>({
    async start(controller) {
      for (const frame of [1, 2, 3]) {
        controller.enqueue(new Uint8Array([0, 0, 0, 1, frame]));
        await Bun.sleep(5);
      }
      controller.close();
    },
  });

const unused = () => Effect.die("not used by the hub proxy");

const stubService = DeviceService.of({
  getState: unused(),
  getSettings: unused(),
  updateSettings: unused,
  listDevices: unused(),
  openDevice: unused,
  shutdownDevice: unused,
  getDeviceDetail: unused,
  runAction: unused,
  screenshot: unused,
  testSshHost: unused,
  addSshHost: unused,
  removeSshHost: unused,
  resolveHubUpstream: () =>
    hubRunning
      ? Effect.succeed({ origin: `http://127.0.0.1:${hub.port}`, token: HUB_TOKEN })
      : Effect.fail(
          new DeviceServiceError({
            reason: "not_running",
            detail: "The device hub is not running.",
          }),
        ),
  agentEnvironment: () => ({}),
});

const provide = <A>(effect: Effect.Effect<A, never, DeviceService>) =>
  Effect.runPromise(effect.pipe(Effect.provideService(DeviceService, stubService)));

beforeAll(() => {
  hub = Bun.serve<undefined>({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request, server) {
      const url = new URL(request.url);
      if (request.headers.get("upgrade") === "websocket") {
        seenSocketHeaders.push(request.headers);
        return server.upgrade(request, { data: undefined })
          ? undefined
          : new Response("no upgrade", { status: 400 });
      }
      seen.push({
        method: request.method,
        path: url.pathname,
        search: url.search,
        headers: request.headers,
        body: await request.text(),
      });
      if (url.pathname === "/api/devices") {
        return Response.json(
          { simulators: [], emulators: [] },
          { headers: { "set-cookie": "hub=1", "cache-control": "max-age=60" } },
        );
      }
      if (url.pathname.endsWith("/stream.avcc")) {
        return new Response(avccStream(), { headers: { "content-type": "video/avcc" } });
      }
      if (url.pathname.endsWith("/webrtc/offer")) {
        return Response.json({
          answer: "sdp-answer",
          received: request.headers.get("content-type"),
        });
      }
      return new Response("unexpected", { status: 500 });
    },
    websocket: {
      open(ws) {
        ws.send("hello from hub");
      },
      message(ws, message) {
        if (typeof message === "string") ws.send(`echo:${message}`);
        else ws.send(new Uint8Array([...message].reverse()));
      },
    },
  });

  proxy = Bun.serve<{ readonly relay: HubSocketRelay }>({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(request, server) {
      const url = new URL(request.url);
      if (request.headers.get("upgrade")?.toLowerCase() === "websocket") {
        const plan = await provide(prepareHubSocket(request, url));
        if (plan.kind === "reject") return plan.response;
        return server.upgrade(request, { data: { relay: plan.relay } })
          ? undefined
          : new Response("upgrade failed", { status: 400 });
      }
      return (
        (await provide(handleDeviceApiRequest(request, url))) ?? new Response(null, { status: 404 })
      );
    },
    websocket: {
      open: (ws) => ws.data.relay.open(ws),
      message: (ws, message) => ws.data.relay.message(message),
      close: (ws) => ws.data.relay.close(),
    },
  });
});

afterAll(async () => {
  await proxy.stop(true);
  await hub.stop(true);
});

const proxyUrl = (path: string) => `http://127.0.0.1:${proxy.port}/api/devices/hub${path}`;

describe("device hub proxy", () => {
  it("forwards an allow-listed GET with the hub token and strips client credentials", async () => {
    const response = await fetch(proxyUrl("/api/devices?hostId=local&verbose=1"), {
      headers: {
        cookie: "session=abc",
        authorization: "Bearer client",
        origin: "https://evil.test",
      },
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ simulators: [], emulators: [] });
    expect(response.headers.get("cache-control")).toBe("no-store, no-transform");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("set-cookie")).toBeNull();
    const upstream = seen.at(-1)!;
    expect(upstream.path).toBe("/api/devices");
    expect(upstream.search).toBe("?verbose=1");
    expect(upstream.headers.get("authorization")).toBe(`Bearer ${HUB_TOKEN}`);
    expect(upstream.headers.get("cookie")).toBeNull();
    expect(upstream.headers.get("origin")).toBe(`http://127.0.0.1:${hub.port}`);
  });

  it("relays a WebRTC offer body and content type to the serve-sim helper", async () => {
    const response = await fetch(proxyUrl("/vendor/serve-sim/helper/ABC-123/webrtc/offer"), {
      method: "POST",
      headers: { "content-type": "application/json", cookie: "a=b" },
      body: JSON.stringify({ sdp: "offer" }),
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ answer: "sdp-answer", received: "application/json" });
    const upstream = seen.at(-1)!;
    expect(upstream.method).toBe("POST");
    expect(JSON.parse(upstream.body)).toEqual({ sdp: "offer" });
    expect(upstream.headers.get("cookie")).toBeNull();
  });

  it("streams AVCC frames with no-store, no-transform headers", async () => {
    const response = await fetch(proxyUrl("/vendor/serve-sim/helper/ABC-123/stream.avcc"));

    expect(response.headers.get("cache-control")).toBe("no-store, no-transform");
    expect(response.headers.get("content-type")).toBe("video/avcc");
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect([...bytes]).toEqual([0, 0, 0, 1, 1, 0, 0, 0, 1, 2, 0, 0, 0, 1, 3]);
  });

  it("rejects paths outside the allow-list with 404 and wrong methods with 405", async () => {
    const before = seen.length;
    const statuses = await Promise.all([
      fetch(proxyUrl("/api/devices/boot"), { method: "POST" }),
      fetch(proxyUrl("/vendor/serve-sim/exec")),
      fetch(proxyUrl("/vendor/serve-sim/helper/%2e%2e/stream.mjpeg")),
      fetch(proxyUrl("/api/devices"), { method: "POST" }),
      fetch(proxyUrl("/vendor/serve-sim/helper/ABC/webrtc/offer")),
      fetch(proxyUrl("/vendor/serve-emu/api/fold"), { method: "DELETE" }),
    ]).then((responses) => responses.map((response) => response.status));

    expect(statuses).toEqual([404, 404, 404, 405, 405, 405]);
    expect(seen.length).toBe(before);
  });

  it("answers 503 when the host's hub is not running", async () => {
    hubRunning = false;
    try {
      const response = await fetch(proxyUrl("/api/devices"));
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ error: "The device hub is not running." });
    } finally {
      hubRunning = true;
    }
  });

  it("relays WebSocket frames both ways with the hub token", async () => {
    const socket = new WebSocket(
      `ws://127.0.0.1:${proxy.port}/api/devices/hub/vendor/serve-sim/helper/ws?hostId=local`,
    );
    socket.binaryType = "arraybuffer";
    const received: Array<string | number[]> = [];
    const waitFor = (count: number) =>
      new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`Got ${JSON.stringify(received)}`)), 3_000);
        const check = () => {
          if (received.length < count) return;
          clearTimeout(timer);
          resolve();
        };
        socket.addEventListener("message", check);
        check();
      });
    socket.addEventListener("message", (event) => {
      const data: unknown = event.data;
      if (typeof data === "string") received.push(data);
      else if (data instanceof ArrayBuffer) received.push([...new Uint8Array(data)]);
    });
    await new Promise((resolve) => socket.addEventListener("open", resolve, { once: true }));

    socket.send("tap 10 20");
    socket.send(new Uint8Array([1, 2, 3]));
    await waitFor(3);
    socket.close();

    expect(received).toEqual(["hello from hub", "echo:tap 10 20", [3, 2, 1]]);
    expect(seenSocketHeaders.at(-1)?.get("authorization")).toBe(`Bearer ${HUB_TOKEN}`);
  });

  it("refuses WebSocket upgrades to paths that are not hub sockets", async () => {
    const socket = new WebSocket(`ws://127.0.0.1:${proxy.port}/api/devices/hub/api/devices`);
    const outcome = await new Promise<string>((resolve) => {
      socket.addEventListener("open", () => resolve("open"));
      socket.addEventListener("error", () => resolve("error"));
    });

    expect(outcome).toBe("error");
  });
});
