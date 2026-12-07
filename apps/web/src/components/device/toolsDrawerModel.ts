import type { DeviceActionInput } from "@scuttle/contracts";

export type Built =
  | { readonly kind: "ok"; readonly input: DeviceActionInput; readonly done: string }
  | { readonly kind: "invalid"; readonly message: string };

const invalid = (message: string): Built => ({ kind: "invalid", message });

const APP_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const URL_SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*:\S+$/;

export interface LocationPreset {
  readonly label: string;
  readonly latitude: number;
  readonly longitude: number;
}

export const LOCATION_PRESETS: ReadonlyArray<LocationPreset> = [
  { label: "Cupertino", latitude: 37.3349, longitude: -122.009 },
  { label: "New York", latitude: 40.7128, longitude: -74.006 },
  { label: "London", latitude: 51.5072, longitude: -0.1276 },
  { label: "Tokyo", latitude: 35.6762, longitude: 139.6503 },
];

const parseCoordinate = (raw: string, limit: number): number | null => {
  const trimmed = raw.trim();
  if (!/^-?\d+(\.\d+)?$/.test(trimmed)) return null;
  const value = Number(trimmed);

  return Math.abs(value) <= limit ? value : null;
};

export const buildLocation = (latitude: string, longitude: string): Built => {
  const lat = parseCoordinate(latitude, 90);
  const lng = parseCoordinate(longitude, 180);
  if (lat === null) return invalid("Latitude must be a number from -90 to 90.");
  if (lng === null) return invalid("Longitude must be a number from -180 to 180.");

  return {
    kind: "ok",
    input: { type: "setLocation", latitude: lat, longitude: lng },
    done: `Location set to ${lat}, ${lng}.`,
  };
};

export const buildOpenUrl = (raw: string): Built => {
  const url = raw.trim();
  if (url.length === 0) return invalid("Enter a link such as myapp://home or https://example.com.");
  if (url.length > 2048 || !URL_SCHEME.test(url)) {
    return invalid("A link needs a scheme, such as myapp://home or https://example.com.");
  }

  return { kind: "ok", input: { type: "openUrl", url }, done: `Opened ${url}.` };
};

const checkAppId = (raw: string): string | null => {
  const appId = raw.trim();
  if (appId.length === 0) return "Enter a bundle ID, such as com.example.app.";
  if (appId.length > 255 || !APP_ID.test(appId)) {
    return "A bundle ID uses letters, digits, dots, dashes, and underscores.";
  }
  return null;
};

export const buildAppAction = (kind: "launchApp" | "terminateApp", raw: string): Built => {
  const problem = checkAppId(raw);
  if (problem !== null) return invalid(problem);
  const appId = raw.trim();

  return {
    kind: "ok",
    input: { type: kind, appId },
    done: kind === "launchApp" ? `Launched ${appId}.` : `Stopped ${appId}.`,
  };
};

export const buildPush = (appIdRaw: string, title: string, body: string): Built => {
  const problem = checkAppId(appIdRaw);
  if (problem !== null) return invalid(problem);
  if (title.trim().length === 0 && body.trim().length === 0) {
    return invalid("Give the notification a title or a body.");
  }
  const appId = appIdRaw.trim();
  const alert = {
    ...(title.trim() === "" ? {} : { title: title.trim() }),
    ...(body.trim() === "" ? {} : { body: body.trim() }),
  };

  return {
    kind: "ok",
    input: { type: "sendPush", appId, payload: { aps: { alert, sound: "default" } } },
    done: `Sent a notification to ${appId}.`,
  };
};
