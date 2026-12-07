import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { IOS_TAG, readTagged, taggedJson } from "../../src/lib/device/deviceInput.ts";
import {
  createDeviceStreamClient,
  type DeviceStreamDeps,
  type SocketLike,
} from "../../src/lib/device/deviceStreamClient.ts";
import {
  type HubStreamInfo,
  NO_STREAM_INFO,
  parseHubStreamInfo,
  planTransports,
  type TransportEvents,
  type TransportKind,
} from "../../src/lib/device/deviceVideo.ts";

beforeAll(() => GlobalRegistrator.register());
afterAll(() => GlobalRegistrator.unregister());

const TARGET = {
  base: "http://scuttle.test",
  hostId: "local",
  platform: "ios",
  deviceId: "SIM-1",
} as const;

class FakeSocket implements SocketLike {
  binaryType: BinaryType = "blob";
  readyState = 0;
  onopen: SocketLike["onopen"] = null;
  onmessage: SocketLike["onmessage"] = null;
  onclose: SocketLike["onclose"] = null;
  onerror: SocketLike["onerror"] = null;
  readonly sent: Array<string | Uint8Array> = [];
  closedWith: number | null = null;

  constructor(readonly url: string) {}

  send(data: string | Uint8Array<ArrayBuffer>) {
    this.sent.push(data);
  }
  close(code?: number) {
    this.closedWith = code ?? 1000;
  }
  open() {
    this.readyState = 1;
    this.onopen?.(new Event("open"));
  }
  receive(tag: number, payload?: unknown) {
    const bytes = payload === undefined ? new Uint8Array([tag]) : taggedJson(tag, payload);
    this.onmessage?.(new MessageEvent("message", { data: bytes.buffer }));
  }
}

interface Started {
  readonly kind: TransportKind;
  readonly events: TransportEvents;
  stopped: boolean;
}

const setup = (options: { info?: HubStreamInfo; webcodecs?: boolean } = {}) => {
  const started: Array<Started> = [];
  const sockets: Array<FakeSocket> = [];
  const factory =
    (kind: TransportKind) => (_target: unknown, _info: unknown, events: TransportEvents) => {
      const entry: Started = { kind, events, stopped: false };
      started.push(entry);
      return {
        kind,
        element: document.createElement(kind === "mjpeg" ? "img" : "video"),
        stop: () => {
          entry.stopped = true;
        },
      };
    };
  const deps: DeviceStreamDeps = {
    transports: { webrtc: factory("webrtc"), avcc: factory("avcc"), mjpeg: factory("mjpeg") },
    support: { webrtc: true, webcodecs: options.webcodecs ?? false },
    probe: async () => options.info ?? NO_STREAM_INFO,
    openSocket: (url) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    },
    retryDelayMs: () => 0,
  };
  const client = createDeviceStreamClient(TARGET, deps);

  return { client, started, sockets };
};

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

describe("planTransports", () => {
  test("tries WebRTC, then WebCodecs H.264, then MJPEG on iOS", () => {
    const all = { webrtc: true, webcodecs: true };
    expect(planTransports("ios", all, NO_STREAM_INFO)).toEqual(["webrtc", "avcc", "mjpeg"]);
    expect(planTransports("ios", { webrtc: false, webcodecs: false }, NO_STREAM_INFO)).toEqual([
      "mjpeg",
    ]);
  });

  test("follows the transport the hub advertises", () => {
    const all = { webrtc: true, webcodecs: true };
    expect(planTransports("ios", all, { transport: "webrtc", iceServers: [] })).toEqual(["webrtc"]);
    expect(planTransports("ios", all, { transport: "mjpeg", iceServers: [] })).toEqual(["mjpeg"]);
    expect(planTransports("ios", all, { transport: "avcc", iceServers: [] })).toEqual([
      "avcc",
      "mjpeg",
    ]);
    expect(planTransports("android", all, NO_STREAM_INFO)).toEqual(["webrtc"]);
  });

  test("reads stream settings and ICE servers from the hub's /api reply", () => {
    expect(
      parseHubStreamInfo({
        streamSettings: {
          transport: "webrtc",
          iceServers: [{ urls: "stun:stun.test" }, { urls: 4 }],
        },
      }),
    ).toEqual({ transport: "webrtc", iceServers: [{ urls: "stun:stun.test" }] });
    expect(parseHubStreamInfo({ stream: { transport: "smoke" } }).transport).toBeNull();
    expect(parseHubStreamInfo("nope")).toEqual(NO_STREAM_INFO);
  });
});

describe("createDeviceStreamClient", () => {
  test("falls back from WebRTC to MJPEG when WebRTC is unsupported and WebCodecs is missing", async () => {
    const { client, started } = setup();
    client.start();
    await settle();
    expect(started.map((entry) => entry.kind)).toEqual(["webrtc"]);
    expect(client.getState().status).toBe("connecting");

    started[0]?.events.onFailure("unsupported", "The WebRTC offer answered 404.");
    expect(started[0]?.stopped).toBe(true);
    expect(started.map((entry) => entry.kind)).toEqual(["webrtc", "mjpeg"]);
    expect(client.getState().transport).toBe("mjpeg");

    started[1]?.events.onFrame(390, 844);
    expect(client.getState()).toMatchObject({
      status: "streaming",
      transport: "mjpeg",
      screen: { width: 390, height: 844, orientation: "portrait" },
    });
    client.stop();
  });

  test("retries the same transport after a dropped stream", async () => {
    const { client, started } = setup({ info: { transport: "mjpeg", iceServers: [] } });
    client.start();
    await settle();
    started[0]?.events.onFailure("dropped", "The MJPEG stream stopped.");
    expect(client.getState().status).toBe("reconnecting");
    await settle();
    expect(started.map((entry) => entry.kind)).toEqual(["mjpeg", "mjpeg"]);
    client.stop();
  });

  test("sends touches only after serve-sim admits input, remapped for a landscape device", async () => {
    const { client, sockets } = setup({ info: { transport: "mjpeg", iceServers: [] } });
    client.start();
    await settle();
    const socket = sockets[0];
    expect(socket?.url).toBe(
      "ws://scuttle.test/api/devices/hub/vendor/serve-sim/helper/ws?device=SIM-1&hostId=local",
    );
    socket?.open();
    client.touch("begin", { x: 0.5, y: 0.5 });
    expect(socket?.sent).toHaveLength(0);

    socket?.receive(IOS_TAG.inputAdmitted);
    socket?.receive(IOS_TAG.screenConfig, {
      width: 1179,
      height: 2556,
      orientation: "landscape_left",
    });
    expect(client.getState().inputConnected).toBe(true);
    client.touch("begin", { x: 0.25, y: 0.1 });
    client.key("down", "KeyA", "a");
    client.button("home");
    client.rotate();
    const decoded = (socket?.sent ?? []).map((frame) =>
      readTagged(typeof frame === "string" ? new TextEncoder().encode(frame) : frame),
    );
    expect(decoded).toEqual([
      { tag: IOS_TAG.touch, payload: { type: "begin", x: 0.1, y: 0.75 } },
      { tag: IOS_TAG.key, payload: { type: "down", usage: 0x04 } },
      { tag: IOS_TAG.button, payload: { button: "home" } },
      { tag: IOS_TAG.orientation, payload: { orientation: "portrait_upside_down" } },
    ]);
    client.stop();
  });

  test("closes the video and the input socket on stop and stays quiet afterwards", async () => {
    const { client, started, sockets } = setup({ info: { transport: "mjpeg", iceServers: [] } });
    client.start();
    await settle();
    client.stop();
    expect(started[0]?.stopped).toBe(true);
    expect(sockets[0]?.closedWith).toBe(1000);
    expect(client.getState().status).toBe("idle");
    started[0]?.events.onFrame(100, 200);
    expect(client.getState().status).toBe("idle");
  });

  test("reconnects the input socket after a transient drop", async () => {
    const { client, sockets } = setup({ info: { transport: "mjpeg", iceServers: [] } });
    client.start();
    await settle();
    sockets[0]?.onclose?.(new CloseEvent("close", { code: 1006 }));
    await settle();
    expect(sockets).toHaveLength(2);
    client.stop();
  });
});
