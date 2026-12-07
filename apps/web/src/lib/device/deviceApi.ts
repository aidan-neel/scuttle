import {
  DEVICE_HUB_ROUTE_PREFIX,
  type DeviceActionInput,
  DeviceDetail,
  type DeviceHostId,
  type DevicePlatform,
  type DeviceRef,
  DeviceServiceState,
  DeviceSession,
  DeviceSummary,
  SshDeviceHostTestResult,
  type SshDeviceHostInput,
  type UpdateDeviceSettingsInput,
} from "@scuttle/contracts";
import * as Schema from "effect/Schema";
import { resolveDesktopServerUrl } from "@/lib/desktopBridge.ts";

export class DeviceApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "DeviceApiError";
  }
}

const decodeState = Schema.decodeUnknownSync(DeviceServiceState);
const decodeDevices = Schema.decodeUnknownSync(Schema.Array(DeviceSummary));
const decodeSession = Schema.decodeUnknownSync(DeviceSession);
const decodeDetail = Schema.decodeUnknownSync(DeviceDetail);
const decodeSshTest = Schema.decodeUnknownSync(SshDeviceHostTestResult);

let serverBase: Promise<string> | null = null;

/** The server origin inside the desktop app; "" in a browser, where requests stay same-origin. */
export const deviceServerBase = (): Promise<string> => {
  serverBase ??= resolveDesktopServerUrl().then((url) => (url ?? "").replace(/\/+$/, ""));
  return serverBase;
};

const errorMessage = (payload: unknown, status: number): string => {
  if (typeof payload === "object" && payload !== null && "error" in payload) {
    const message = payload.error;
    if (typeof message === "string" && message.length > 0) return message;
  }
  return `The device request failed with HTTP ${status}.`;
};

const send = async (path: string, init?: RequestInit): Promise<Response> => {
  const base = await deviceServerBase();
  const headers: HeadersInit =
    init?.body === undefined ? {} : { "content-type": "application/json" };
  const response = await fetch(`${base}${path}`, { cache: "no-store", headers, ...init });
  if (response.ok) return response;
  const payload: unknown = await response.json().catch(() => null);
  throw new DeviceApiError(errorMessage(payload, response.status), response.status);
};

const json = async <A>(path: string, decode: (input: unknown) => A, init?: RequestInit) =>
  decode(await (await send(path, init)).json());

const body = (method: string, value: unknown): RequestInit => ({
  method,
  body: JSON.stringify(value),
});

const devicePath = (ref: DeviceRef, action: "detail" | "action" | "screenshot") =>
  `/api/devices/${encodeURIComponent(ref.hostId)}/${encodeURIComponent(ref.deviceId)}/${action}`;

export const deviceApi = {
  getState: () => json("/api/devices/state", decodeState),
  updateSettings: (input: UpdateDeviceSettingsInput) =>
    json("/api/devices/settings", decodeState, body("PATCH", input)),
  listDevices: () => json("/api/devices/list", decodeDevices),
  openDevice: (ref: DeviceRef) => json("/api/devices/open", decodeSession, body("POST", ref)),
  shutdownDevice: async (ref: DeviceRef) => {
    await send("/api/devices/shutdown", body("POST", ref));
  },
  testSshHost: (input: SshDeviceHostInput) =>
    json("/api/devices/hosts/ssh/test", decodeSshTest, body("POST", input)),
  addSshHost: (input: SshDeviceHostInput) =>
    json("/api/devices/hosts/ssh", decodeState, body("POST", input)),
  removeSshHost: (hostId: DeviceHostId) =>
    json(`/api/devices/hosts/ssh/${encodeURIComponent(hostId)}`, decodeState, {
      method: "DELETE",
    }),
  getDetail: (ref: DeviceRef) => json(devicePath(ref, "detail"), decodeDetail),
  runAction: async (ref: DeviceRef, input: DeviceActionInput) => {
    await send(devicePath(ref, "action"), body("POST", input));
  },
  screenshot: async (ref: DeviceRef) => (await send(devicePath(ref, "screenshot"))).blob(),
};

export interface DeviceHubTarget {
  readonly base: string;
  readonly hostId: string;
  readonly platform: DevicePlatform;
  readonly deviceId: string;
}

export const vendorOf = (platform: DevicePlatform) =>
  platform === "ios" ? "/vendor/serve-sim" : "/vendor/serve-emu";

/** A hub path routed through the server's device proxy, which adds the hub token. */
export const hubHttpUrl = (
  target: DeviceHubTarget,
  path: string,
  params: Readonly<Record<string, string>> = {},
): string => {
  const search = new URLSearchParams({ ...params, hostId: target.hostId });
  return `${target.base}${DEVICE_HUB_ROUTE_PREFIX}${vendorOf(target.platform)}${path}?${search}`;
};

export const hubWsUrl = (
  target: DeviceHubTarget,
  path: string,
  params: Readonly<Record<string, string>> = {},
  location: Pick<Location, "protocol" | "host"> = globalThis.location,
): string => {
  const http = hubHttpUrl(target, path, params);
  if (/^https?:/.test(http)) return http.replace(/^http/, "ws");
  const scheme = location.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${location.host}${http}`;
};
