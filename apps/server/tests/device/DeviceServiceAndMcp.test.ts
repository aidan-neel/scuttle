import { describe, expect, it } from "bun:test";
import * as NodePath from "node:path";
import {
  type DeviceHostKind,
  DeviceHostId,
  DeviceId,
  DeviceServiceState,
  DeviceSession,
  DeviceSummary,
  LOCAL_DEVICE_HOST_ID,
  type SshDeviceHostConfig,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { SCUTTLE_MCP_TOOLS } from "../../src/mcp/mcpToolDefs.ts";
import {
  AGENTS_DISABLED_MESSAGE,
  DEVICE_MCP_TOOL_NAMES,
  dispatchDeviceMcpTool,
} from "../../src/mcp/deviceMcpTools.ts";
import { listSessionTools } from "../../src/mcp/sessionTools.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { makeAppLayer } from "../../src/server.ts";
import { agentDeviceEnv } from "../../src/services/device/agentDeviceEnv.ts";
import type {
  DeviceCommandRunner,
  DeviceHostOperations,
  DeviceHostReady,
  HostDevice,
} from "../../src/services/device/DeviceHost.ts";
import {
  DEVICES_DISABLED_MESSAGE,
  DeviceService,
} from "../../src/services/device/DeviceService.ts";
import { apiRequest, runApp } from "../support/appRun.ts";
import { withHarness } from "../support/scuttleMcpHarness.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47]);
const SIMULATOR: HostDevice = {
  id: DeviceId.make("SIM-1"),
  name: "iPhone 17",
  version: "iOS 26.0",
  platform: "ios",
  booted: false,
  physical: false,
};

const makeFakeHost = (id: string, label: string, kind: DeviceHostKind) => {
  const calls: Array<string> = [];
  let current: DeviceHostReady | null = null;
  const run: DeviceCommandRunner = (command, args) =>
    Effect.sync(() => {
      calls.push([command, ...args].join(" "));
      return { stdout: "", stderr: "", code: 0 };
    });
  const ready = (agent: boolean): DeviceHostReady => ({
    nodePath: "node",
    hub: { origin: "http://127.0.0.1:9", token: "hub-token" },
    run,
    helpers: { serveSimAxSettings: null, serveSimCli: null },
    agentDevice: agent ? { baseUrl: "http://127.0.0.1:7001", token: "agent-token" } : null,
    devices: {
      list: Effect.sync(() => ({ devices: [SIMULATOR], detail: null })),
      boot: (device) =>
        Effect.sync(() => {
          calls.push(`boot ${device.id}`);
          return device.id;
        }),
      shutdown: (device) =>
        Effect.sync(() => {
          calls.push(`shutdown ${device.id}`);
        }),
      screenshot: () => Effect.succeed(PNG),
    },
  });
  const host: DeviceHostOperations = {
    id: DeviceHostId.make(id),
    kind,
    label,
    summary: Effect.sync(() => ({
      id: DeviceHostId.make(id),
      kind,
      label,
      status: current === null ? "idle" : "ready",
      platforms: [{ platform: "ios", available: true, reason: null }],
    })),
    start: ({ agent }) =>
      Effect.sync(() => {
        calls.push(`start agent=${agent}`);
        current = ready(agent);
        return current;
      }),
    current: Effect.sync(() => current),
    stop: Effect.sync(() => {
      calls.push("stop");
      current = null;
    }),
  };
  return { host, calls };
};

const makeLayer = (overrides: { readonly dbPath?: string; readonly dataDir?: string } = {}) => {
  const local = makeFakeHost(LOCAL_DEVICE_HOST_ID, "This computer", "local");
  const ssh: Array<ReturnType<typeof makeFakeHost>> = [];
  const layer = makeAppLayer(
    { dbPath: ":memory:", ...overrides },
    undefined,
    undefined,
    undefined,
    {
      deviceOptions: {
        makeLocalHost: () => local.host,
        makeSshHost: (config: SshDeviceHostConfig) => {
          const fake = makeFakeHost(config.id, config.label, "ssh");
          ssh.push(fake);
          return fake.host;
        },
        sshRunner: () =>
          Effect.succeed({
            code: 0,
            stderr: "",
            stdout: JSON.stringify({ nodePath: "/usr/bin/node", platforms: [], tools: null }),
          }),
      },
    },
  );
  return { layer, local, ssh };
};

const ErrorBody = Schema.Struct({ error: Schema.String });
const TestResultBody = Schema.Struct({ kind: Schema.String });

const json =
  <A>(schema: Schema.Decoder<A>) =>
  (response: Response | null) =>
    Effect.promise(async () => ({
      status: response?.status,
      body: Schema.decodeUnknownSync(schema)(await response?.json()),
    }));

const enable = (input: { enabled?: boolean; agentsCanUseDevices?: boolean }) =>
  apiRequest("PATCH", "/api/devices/settings", input).pipe(
    Effect.flatMap(json(DeviceServiceState)),
  );

describe("device settings", () => {
  const temp = useTempDirs();

  it("persists settings and SSH hosts across server restarts", async () => {
    const dir = temp.make("scuttle-devices-");
    const paths = { dbPath: NodePath.join(dir, "state.sqlite"), dataDir: dir };

    await runApp(
      () =>
        Effect.gen(function* () {
          expect((yield* enable({ enabled: true, agentsCanUseDevices: true })).status).toBe(200);
          const added = yield* apiRequest("POST", "/api/devices/hosts/ssh", {
            label: "Studio Mac",
            target: "dev@studio.local",
          }).pipe(Effect.flatMap(json(DeviceServiceState)));
          expect(added.status).toBe(201);
        }),
      makeLayer(paths).layer,
    );

    await runApp(
      () =>
        Effect.gen(function* () {
          const { body } = yield* apiRequest("GET", "/api/devices/state").pipe(
            Effect.flatMap(json(DeviceServiceState)),
          );
          expect(body.settings).toMatchObject({ enabled: true, agentsCanUseDevices: true });
          expect(body.settings.sshHosts.map((host) => host.target)).toEqual(["dev@studio.local"]);
          expect(body.hosts.map((host) => host.kind)).toEqual(["local", "ssh"]);
        }),
      makeLayer(paths).layer,
    );
  });

  it("refuses device work until devices are enabled and never starts a host", async () => {
    const { layer, local } = makeLayer();
    await runApp(
      () =>
        Effect.gen(function* () {
          const listed = yield* apiRequest("GET", "/api/devices/list").pipe(
            Effect.flatMap(json(ErrorBody)),
          );
          const hub = yield* apiRequest("GET", "/api/devices/hub/api/devices");

          expect(listed).toEqual({ status: 409, body: { error: DEVICES_DISABLED_MESSAGE } });
          expect(hub?.status).toBe(409);
          expect(local.calls).toEqual([]);
        }),
      layer,
    );
  });

  it("stops running hosts when devices are turned off", async () => {
    const { layer, local } = makeLayer();
    await runApp(
      () =>
        Effect.gen(function* () {
          yield* enable({ enabled: true });
          yield* apiRequest("GET", "/api/devices/list");
          const { body } = yield* enable({ enabled: false });

          expect(local.calls).toEqual(["start agent=false", "stop"]);
          expect(body.devices).toEqual([]);
        }),
      layer,
    );
  });
});

describe("device routes", () => {
  it("lists, opens, acts on, captures, and shuts down a device", async () => {
    const { layer, local } = makeLayer();
    await runApp(
      (events) =>
        Effect.gen(function* () {
          yield* enable({ enabled: true });
          const hubBeforeStart = yield* apiRequest("GET", "/api/devices/hub/api/devices");
          expect(hubBeforeStart?.status).toBe(503);

          const listed = yield* apiRequest("GET", "/api/devices/list").pipe(
            Effect.flatMap(json(Schema.Array(DeviceSummary))),
          );
          expect(listed.body).toEqual([
            { ...SIMULATOR, hostId: LOCAL_DEVICE_HOST_ID, hostLabel: "This computer" },
          ]);

          const ref = { hostId: LOCAL_DEVICE_HOST_ID, deviceId: "SIM-1" };
          const opened = yield* apiRequest("POST", "/api/devices/open", ref).pipe(
            Effect.flatMap(json(DeviceSession)),
          );
          expect(opened.body).toMatchObject({
            hostId: "local",
            deviceId: "SIM-1",
            platform: "ios",
          });

          const action = yield* apiRequest("POST", "/api/devices/local/SIM-1/action", {
            type: "openUrl",
            url: "myapp://orders/1",
          });
          const badAction = yield* apiRequest("POST", "/api/devices/local/SIM-1/action", {
            type: "exec",
            cmd: "ls",
          });
          const unknown = yield* apiRequest("GET", "/api/devices/local/SIM-404/detail");
          expect(action?.status).toBe(204);
          expect(badAction?.status).toBe(400);
          expect(unknown?.status).toBe(404);
          expect(local.calls).toContain("xcrun simctl openurl SIM-1 myapp://orders/1");

          const shot = yield* apiRequest("GET", "/api/devices/local/SIM-1/screenshot");
          expect(shot?.headers.get("content-type")).toBe("image/png");
          expect(new Uint8Array(yield* Effect.promise(() => shot!.arrayBuffer()))).toEqual(PNG);

          const stateWhileOpen = yield* apiRequest("GET", "/api/devices/state").pipe(
            Effect.flatMap(json(DeviceServiceState)),
          );
          expect(stateWhileOpen.body.activeSessions).toHaveLength(1);

          expect((yield* apiRequest("POST", "/api/devices/shutdown", ref))?.status).toBe(204);
          const after = yield* apiRequest("GET", "/api/devices/state").pipe(
            Effect.flatMap(json(DeviceServiceState)),
          );
          expect(after.body.activeSessions).toEqual([]);
          expect(local.calls).toContain("boot SIM-1");
          expect(local.calls).toContain("shutdown SIM-1");
          expect(events.some((event) => event.kind === "device.state.updated")).toBe(true);
        }),
      layer,
    );
  });

  it("tests, adds, rejects duplicates of, and removes SSH hosts", async () => {
    const { layer, ssh } = makeLayer();
    await runApp(
      () =>
        Effect.gen(function* () {
          const host = { label: "Studio Mac", target: "dev@studio.local", port: 2222 };
          const tested = yield* apiRequest("POST", "/api/devices/hosts/ssh/test", host).pipe(
            Effect.flatMap(json(TestResultBody)),
          );
          const invalid = yield* apiRequest("POST", "/api/devices/hosts/ssh", {
            label: "x",
            target: "-oProxyCommand=x",
          });
          const added = yield* apiRequest("POST", "/api/devices/hosts/ssh", host).pipe(
            Effect.flatMap(json(DeviceServiceState)),
          );
          const duplicate = yield* apiRequest("POST", "/api/devices/hosts/ssh", host);

          expect(tested.body.kind).toBe("ok");
          expect(invalid?.status).toBe(400);
          expect(added.status).toBe(201);
          expect(duplicate?.status).toBe(400);

          const hostId = added.body.settings.sshHosts[0]!.id;
          const removed = yield* apiRequest("DELETE", `/api/devices/hosts/ssh/${hostId}`).pipe(
            Effect.flatMap(json(DeviceServiceState)),
          );
          const missing = yield* apiRequest("DELETE", `/api/devices/hosts/ssh/${hostId}`);

          expect(removed.body.settings.sshHosts).toEqual([]);
          expect(removed.body.hosts.map((entry) => entry.id)).toEqual([LOCAL_DEVICE_HOST_ID]);
          expect(missing?.status).toBe(404);
          expect(ssh[0]?.calls).toEqual(["stop"]);
        }),
      layer,
    );
  });
});

describe("device MCP tools", () => {
  it("defers the device tools but keeps them searchable and callable through the proxy", () =>
    withHarness(async ({ callTool, extensionCalls, rpc }) => {
      expect(DEVICE_MCP_TOOL_NAMES).toEqual([
        "scuttle_device_list",
        "scuttle_device_open",
        "scuttle_device_screenshot",
        "scuttle_device_action",
        "scuttle_device_shutdown",
      ]);
      for (const claims of [{}, { agentId: "agent-1" }, { delegationId: "d-1" }]) {
        const preloaded = listSessionTools(SCUTTLE_MCP_TOOLS, claims).map((tool) => tool.name);
        expect(preloaded.filter((name) => DEVICE_MCP_TOOL_NAMES.includes(name))).toEqual([]);
      }

      const search = await callTool(1, "scuttle_tool_search", {
        query: `select:${DEVICE_MCP_TOOL_NAMES.join(",")}`,
      });
      expect(search.structuredContent).toMatchObject({
        tools: DEVICE_MCP_TOOL_NAMES.map((name) => ({ name })),
      });

      for (const name of DEVICE_MCP_TOOL_NAMES) {
        const { envelope } = await rpc({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "scuttle_tool_call", arguments: { name } },
        });
        expect(envelope?.result).toMatchObject({ isError: false });
      }
      expect(extensionCalls.map((call) => call.name)).toEqual(DEVICE_MCP_TOOL_NAMES);
    }));

  it("refuses until devices and agent access are on, then serves tools and the agent env", async () => {
    const { layer } = makeLayer();
    await runApp(
      () =>
        Effect.gen(function* () {
          const devices = yield* DeviceService;
          const { db } = yield* Sqlite.SqliteDatabase;
          const call = (name: string, args: Record<string, unknown> = {}) =>
            Effect.promise(() =>
              dispatchDeviceMcpTool(name, args, devices).then(
                (value) => ({ ok: true, value }),
                (error: Error) => ({ ok: false, value: error.message }),
              ),
            );

          expect(yield* call("scuttle_device_list")).toEqual({
            ok: false,
            value: DEVICES_DISABLED_MESSAGE,
          });
          yield* enable({ enabled: true });
          expect(yield* call("scuttle_device_list")).toEqual({
            ok: false,
            value: AGENTS_DISABLED_MESSAGE,
          });
          expect(AGENTS_DISABLED_MESSAGE).toContain("Settings → Devices");

          yield* enable({ agentsCanUseDevices: true });
          const listed = yield* call("scuttle_device_list");
          const shot = yield* call("scuttle_device_screenshot", { deviceId: "SIM-1" });
          const action = yield* call("scuttle_device_action", {
            deviceId: "SIM-1",
            action: { type: "setAppearance", value: "dark" },
          });

          expect(listed).toMatchObject({
            ok: true,
            value: { devices: [{ id: "SIM-1", hostId: "local" }] },
          });
          expect(shot).toMatchObject({
            ok: true,
            value: { mimeType: "image/png", base64: Buffer.from(PNG).toString("base64") },
          });
          expect(action).toEqual({ ok: true, value: { ok: true, action: "setAppearance" } });
          expect(agentDeviceEnv(db)).toEqual({
            AGENT_DEVICE_DAEMON_BASE_URL: "http://127.0.0.1:7001",
            AGENT_DEVICE_DAEMON_AUTH_TOKEN: "agent-token",
          });

          yield* enable({ agentsCanUseDevices: false });
          expect(agentDeviceEnv(db)).toEqual({});
        }),
      layer,
    );
  });
});
