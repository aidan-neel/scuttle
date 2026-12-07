import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { parseArgs } from "node:util";
import type { ServerWebSocket } from "bun";
import { axTree, MOCK_DEVICE, renderScreen, SCREEN, type ScreenState } from "./deviceMockScreen.ts";
import { isRecord } from "./json.ts";

/**
 * A stand-in for expo-device-hub's CLI that serves one iOS Simulator the way serve-sim does:
 * device list, boot and shutdown, an animated MJPEG stream of PNG frames, the tagged binary
 * input socket, the accessibility tree and screenshots. `GET /__mock/inputs` (no token) reports
 * every input it received so a test can check exact coordinates and key usages.
 */

const SECOND_DEVICE = { id: "MOCK-IPAD-AIR", name: "iPad Air 13-inch (M3)", version: "iOS 18.4" };
const FRAME_MS = 100;
const TAG = { touch: 0x03, button: 0x04, key: 0x06, orientation: 0x07 } as const;

const { values } = parseArgs({
  args: Bun.argv.slice(2),
  strict: false,
  options: {
    state: { type: "string" },
    port: { type: "string" },
    host: { type: "string" },
  },
});
const stateDir = typeof values.state === "string" ? values.state : process.cwd();
const port = Number(values.port);
const token = crypto.randomUUID().replaceAll("-", "");

const booted = new Set<string>();
const inputs: Array<{ readonly tag: number; readonly payload: unknown }> = [];
let lastTap: ScreenState["lastTap"] = null;
let typed = 0;
let orientation = "portrait";

const appearance = (): ScreenState["appearance"] => {
  try {
    return NodeFS.readFileSync(NodePath.join(stateDir, "appearance"), "utf8").trim() === "dark"
      ? "dark"
      : "light";
  } catch {
    return "light";
  }
};

const frameAt = (frame: number) =>
  renderScreen({ appearance: appearance(), frame, lastTap, typed, now: Date.now() });

const record = (bytes: Uint8Array) => {
  const tag = bytes[0];
  if (tag === undefined) return;
  let payload: unknown = null;
  try {
    payload = JSON.parse(new TextDecoder().decode(bytes.subarray(1)));
  } catch {
    payload = null;
  }
  inputs.push({ tag, payload });
  if (!isRecord(payload)) return;
  const { type, x, y, usage } = payload;
  if (tag === TAG.touch && type === "begin" && typeof x === "number" && typeof y === "number") {
    lastTap = { x, y, at: Date.now() };
  }
  if (tag === TAG.key && type === "down" && usage !== 0xe1) typed += 1;
  if (tag === TAG.orientation && typeof payload.orientation === "string") {
    orientation = payload.orientation;
  }
};

const tagged = (tag: number, payload: unknown) => {
  const json = new TextEncoder().encode(JSON.stringify(payload));
  const frame = new Uint8Array(json.length + 1);
  frame[0] = tag;
  frame.set(json, 1);
  return frame;
};

const screenConfig = () => {
  const landscape = orientation.startsWith("landscape");
  return tagged(0x82, {
    width: landscape ? SCREEN.height : SCREEN.width,
    height: landscape ? SCREEN.width : SCREEN.height,
    orientation,
  });
};

const mjpeg = () => {
  const encoder = new TextEncoder();
  let timer: ReturnType<typeof setInterval> | null = null;
  let frame = 0;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const push = () => {
        const png = frameAt(frame++);
        const head = `--frame\r\nContent-Type: image/png\r\nContent-Length: ${png.length}\r\n\r\n`;
        try {
          controller.enqueue(encoder.encode(head));
          controller.enqueue(png);
          controller.enqueue(encoder.encode("\r\n"));
        } catch {
          if (timer !== null) clearInterval(timer);
        }
      };
      push();
      timer = setInterval(push, FRAME_MS);
    },
    cancel() {
      if (timer !== null) clearInterval(timer);
    },
  });

  return new Response(body, {
    headers: {
      "content-type": "multipart/x-mixed-replace; boundary=frame",
      "cache-control": "no-store",
    },
  });
};

const devices = () => ({
  simulators: [MOCK_DEVICE, SECOND_DEVICE].map((device) => ({
    ...device,
    platform: "ios",
    booted: booted.has(device.id),
    physical: false,
  })),
  emulators: [],
});

const readUdid = async (request: Request) => {
  const body: unknown = await request.json().catch(() => null);
  return typeof body === "object" && body !== null && "udid" in body ? String(body.udid) : "";
};

const HELPER = /^\/vendor\/serve-sim\/helper\/([^/]+)\/(stream\.mjpeg|ax|config|health)$/;

const authorized = async (request: Request, url: URL): Promise<Response> => {
  const path = url.pathname;
  if (path === "/api/devices") return Response.json(devices());
  if (path === "/vendor/serve-sim/grid/api/start" && request.method === "POST") {
    booted.add(await readUdid(request));
    return Response.json({ ok: true });
  }
  if (path === "/vendor/serve-sim/grid/api/shutdown" && request.method === "POST") {
    booted.delete(await readUdid(request));
    return Response.json({ ok: true });
  }
  if (path === "/vendor/serve-sim/api") {
    return Response.json({
      device: url.searchParams.get("device"),
      streamSettings: { transport: "mjpeg" },
    });
  }
  if (path === "/vendor/serve-sim/api/screenshot") {
    return new Response(frameAt(0), { headers: { "content-type": "image/png" } });
  }
  const helper = HELPER.exec(path);
  if (helper === null)
    return Response.json({ error: `No mock route for ${path}` }, { status: 404 });
  if (helper[2] === "stream.mjpeg") return mjpeg();
  if (helper[2] === "ax") return Response.json(axTree());
  if (helper[2] === "config") return Response.json({ ...SCREEN, orientation });
  return Response.json({ ok: true });
};

const server = Bun.serve<{ readonly device: string }>({
  port,
  hostname: "127.0.0.1",
  async fetch(request, bunServer) {
    const url = new URL(request.url);
    if (url.pathname === "/readyz") return new Response("ok");
    if (url.pathname === "/__mock/inputs") return Response.json({ inputs, orientation });
    if (request.headers.get("authorization") !== `Bearer ${token}`) {
      return Response.json({ error: "unauthorized" }, { status: 401 });
    }
    if (url.pathname === "/vendor/serve-sim/helper/ws") {
      const device = url.searchParams.get("device") ?? "";
      if (bunServer.upgrade(request, { data: { device } })) return undefined;
      return new Response("upgrade failed", { status: 400 });
    }
    return authorized(request, url);
  },
  websocket: {
    open(ws: ServerWebSocket<{ readonly device: string }>) {
      ws.send(tagged(0x83, { admitted: true }));
      ws.send(screenConfig());
    },
    message(ws, message) {
      if (typeof message === "string") return;
      const bytes = new Uint8Array(message);
      record(bytes);
      if (bytes[0] === TAG.orientation) ws.send(screenConfig());
    },
  },
});

console.log(`expo-device-hub mock listening on ${server.url} token=${token}`);

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.on(signal, () => {
    void server.stop(true);
    process.exit(0);
  });
}
