import {
  DeviceActionInput,
  DeviceHostId,
  DeviceId,
  type DeviceRef,
  LOCAL_DEVICE_HOST_ID,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { DEVICES_DISABLED_MESSAGE, type DeviceService } from "../services/device/DeviceService.ts";
import type { McpToolDefinition } from "./mcpToolDefs.ts";

type DeviceServiceShape = DeviceService["Service"];

export const AGENTS_DISABLED_MESSAGE =
  'Agents may not use devices. Ask the user to turn on "Agents can use devices" in Settings → Devices, then call this tool again.';

const NonEmpty = Schema.String.check(Schema.isMinLength(1));

const RefArgs = Schema.Struct({
  deviceId: NonEmpty,
  hostId: Schema.optionalKey(NonEmpty),
});
const ActionArgs = Schema.Struct({
  ...RefArgs.fields,
  action: DeviceActionInput,
});

const refProps = {
  deviceId: {
    type: "string",
    minLength: 1,
    description: "Device id from scuttle_device_list. Android ids change when an emulator boots.",
  },
  hostId: {
    type: "string",
    minLength: 1,
    description: `Device host id from scuttle_device_list. Defaults to "${LOCAL_DEVICE_HOST_ID}".`,
  },
};
const refSchema = { type: "object", properties: refProps, required: ["deviceId"] };

const ACTION_SCHEMA = {
  type: "object",
  description:
    "One typed action. type is one of setAppearance {value: light|dark}, setTextSize {value: small|default|large|extra-large}, setToggle {setting: reduceMotion|increaseContrast|reduceTransparency|showBorders|voiceOver|networkEnabled, value: boolean}, setLocation {latitude, longitude}, clearLocation, setPermission {permission, decision: grant|revoke|reset, appId}, openUrl {url}, launchApp {appId}, terminateApp {appId}, sendPush {appId, payload: string or APNs object}.",
  properties: { type: { type: "string" } },
  required: ["type"],
};

export const DEVICE_MCP_TOOLS: ReadonlyArray<McpToolDefinition> = [
  {
    name: "scuttle_device_list",
    title: "List Devices",
    description:
      "List iOS Simulators and Android emulators on this computer and on SSH device hosts, with their boot state and host status. Starts the device hub when needed.",
    inputSchema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "scuttle_device_open",
    title: "Open Device",
    description:
      "Boot a simulator or emulator and attach its live stream so the user can watch and interact with it in Scuttle. Returns the session; use the returned deviceId from then on.",
    inputSchema: refSchema,
  },
  {
    name: "scuttle_device_screenshot",
    title: "Device Screenshot",
    description: "Capture a PNG screenshot of a booted device.",
    inputSchema: refSchema,
  },
  {
    name: "scuttle_device_action",
    title: "Device Action",
    description:
      "Run one typed action on a booted device: appearance, text size, accessibility toggles, location, privacy permissions, deep links, app launch and terminate, or a simulated push (iOS only). No shell commands are accepted.",
    inputSchema: {
      type: "object",
      properties: { ...refProps, action: ACTION_SCHEMA },
      required: ["deviceId", "action"],
    },
  },
  {
    name: "scuttle_device_shutdown",
    title: "Shut Down Device",
    description: "Shut down a simulator or emulator that scuttle_device_open booted.",
    inputSchema: refSchema,
  },
];

export const DEVICE_MCP_TOOL_NAMES = DEVICE_MCP_TOOLS.map((tool) => tool.name);

const toRef = (args: typeof RefArgs.Type): DeviceRef => ({
  hostId: DeviceHostId.make(args.hostId ?? LOCAL_DEVICE_HOST_ID),
  deviceId: DeviceId.make(args.deviceId),
});

const ensureAgentAccess = async (service: DeviceServiceShape) => {
  const settings = await Effect.runPromise(service.getSettings);
  if (!settings.enabled) throw new Error(DEVICES_DISABLED_MESSAGE);
  if (!settings.agentsCanUseDevices) throw new Error(AGENTS_DISABLED_MESSAGE);
};

export const dispatchDeviceMcpTool = async (
  name: string,
  args: Record<string, unknown>,
  service: DeviceServiceShape,
): Promise<unknown> => {
  await ensureAgentAccess(service);
  switch (name) {
    case "scuttle_device_list": {
      const devices = await Effect.runPromise(service.listDevices);
      const state = await Effect.runPromise(service.getState);
      return {
        devices,
        hosts: state.hosts.map((host) => ({
          id: host.id,
          label: host.label,
          status: host.status,
          platforms: host.platforms,
          ...(host.error === undefined ? {} : { error: host.error }),
        })),
      };
    }
    case "scuttle_device_open":
      return await Effect.runPromise(
        service.openDevice(toRef(Schema.decodeUnknownSync(RefArgs)(args))),
      );
    case "scuttle_device_screenshot": {
      const ref = toRef(Schema.decodeUnknownSync(RefArgs)(args));
      const png = await Effect.runPromise(service.screenshot(ref));
      return { ...ref, mimeType: "image/png", base64: Buffer.from(png).toString("base64") };
    }
    case "scuttle_device_action": {
      const parsed = Schema.decodeUnknownSync(ActionArgs)(args);
      await Effect.runPromise(service.runAction(toRef(parsed), parsed.action));
      return { ok: true, action: parsed.action.type };
    }
    case "scuttle_device_shutdown": {
      const ref = toRef(Schema.decodeUnknownSync(RefArgs)(args));
      await Effect.runPromise(service.shutdownDevice(ref));
      return { ok: true, ...ref };
    }
    default:
      throw new Error(`Unknown device tool: ${name}`);
  }
};
