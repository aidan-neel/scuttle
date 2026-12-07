import type {
  DeviceActionInput,
  DeviceAppearance,
  DeviceForegroundApp,
  DevicePermission,
  DevicePlatform,
  DeviceTextSize,
  DeviceToggle,
  DeviceToggleState,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  boundDetail,
  DeviceActionUnavailableError,
  type DeviceCommandResult,
  type DeviceHostReady,
  DeviceOperationError,
} from "./DeviceHost.ts";

export type DeviceActionHost = Pick<DeviceHostReady, "run" | "helpers" | "nodePath">;

export interface DeviceDetailReading {
  readonly foregroundApp: DeviceForegroundApp | null;
  readonly appearance: DeviceAppearance | null;
  readonly textSize: DeviceTextSize | null;
  readonly toggles: DeviceToggleState;
}

const decodeAxStatus = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
);

const IOS_TEXT_SIZES: Record<DeviceTextSize, string> = {
  small: "small",
  default: "large",
  large: "extra-extra-large",
  "extra-large": "accessibility-large",
};

const ANDROID_TEXT_SIZES: Record<DeviceTextSize, string> = {
  small: "0.85",
  default: "1.0",
  large: "1.15",
  "extra-large": "1.3",
};

const IOS_AX_OPTIONS: Partial<Record<DeviceToggle, string>> = {
  reduceMotion: "reduce-motion",
  reduceTransparency: "reduce-transparency",
  showBorders: "show-borders",
  voiceOver: "voiceover",
};

const IOS_PRIVACY_SERVICES: Partial<Record<DevicePermission, string>> = {
  camera: "camera",
  microphone: "microphone",
  photos: "photos",
  contacts: "contacts",
  calendar: "calendar",
  reminders: "reminders",
  location: "location",
  motion: "motion",
  "media-library": "media-library",
  faceid: "faceid",
};

const ANDROID_PERMISSIONS: Partial<Record<DevicePermission, ReadonlyArray<string>>> = {
  camera: ["android.permission.CAMERA"],
  microphone: ["android.permission.RECORD_AUDIO"],
  photos: ["android.permission.READ_MEDIA_IMAGES", "android.permission.READ_EXTERNAL_STORAGE"],
  contacts: ["android.permission.READ_CONTACTS", "android.permission.WRITE_CONTACTS"],
  calendar: ["android.permission.READ_CALENDAR", "android.permission.WRITE_CALENDAR"],
  location: [
    "android.permission.ACCESS_FINE_LOCATION",
    "android.permission.ACCESS_COARSE_LOCATION",
  ],
  notifications: ["android.permission.POST_NOTIFICATIONS"],
  motion: ["android.permission.ACTIVITY_RECOGNITION"],
};

const ANDROID_ANIMATION_KEYS = [
  "animator_duration_scale",
  "transition_animation_scale",
  "window_animation_scale",
];

const unsupported = (operation: string, platform: DevicePlatform) =>
  new DeviceActionUnavailableError({ operation, platform, reason: "unsupported" });

const succeeded = (operation: string) => (result: DeviceCommandResult) =>
  result.code === 0
    ? Effect.succeed(result.stdout)
    : Effect.fail(
        new DeviceOperationError({
          operation,
          reason: "command_failed",
          detail: boundDetail(result.stderr.trim() || `exit code ${result.code}`),
        }),
      );

export const simctlArgs = (udid: string, verb: string, rest: ReadonlyArray<string>) => [
  "simctl",
  verb,
  udid,
  ...rest,
];

const simctl = (
  host: DeviceActionHost,
  udid: string,
  verb: string,
  rest: ReadonlyArray<string>,
  operation: string,
  stdin?: string,
) =>
  host
    .run("xcrun", simctlArgs(udid, verb, rest), stdin === undefined ? undefined : { stdin })
    .pipe(Effect.flatMap(succeeded(operation)));

const axSettings = (
  host: DeviceActionHost,
  udid: string,
  args: ReadonlyArray<string>,
): Effect.Effect<string, DeviceOperationError | DeviceActionUnavailableError> => {
  const helper = host.helpers.serveSimAxSettings;
  if (helper === null) {
    return Effect.fail(
      new DeviceActionUnavailableError({
        operation: "accessibility",
        platform: "ios",
        reason: "helper_missing",
      }),
    );
  }

  return simctl(host, udid, "spawn", [helper, ...args], "accessibility");
};

/** Quotes a word for the device shell, which re-parses what `adb shell` joins. */
export const androidShellWord = (value: string) =>
  /^[\w@%+=:,./-]+$/.test(value) ? value : `'${value.replaceAll("'", "'\\''")}'`;

const adb = (host: DeviceActionHost, serial: string, args: ReadonlyArray<string>, op: string) =>
  host.run("adb", ["-s", serial, ...args]).pipe(Effect.flatMap(succeeded(op)));

const adbShell = (
  host: DeviceActionHost,
  serial: string,
  args: ReadonlyArray<string>,
  op: string,
) => adb(host, serial, ["shell", ...args.map(androidShellWord)], op);

const pushPayload = (payload: string | Readonly<Record<string, unknown>>) =>
  JSON.stringify(typeof payload === "string" ? { aps: { alert: payload } } : payload);

const runIos = Effect.fn("DeviceActions.runIos")(function* (
  host: DeviceActionHost,
  udid: string,
  input: DeviceActionInput,
) {
  switch (input.type) {
    case "setAppearance":
      return yield* simctl(host, udid, "ui", ["appearance", input.value], "appearance");
    case "setTextSize":
      return yield* simctl(
        host,
        udid,
        "ui",
        ["content_size", IOS_TEXT_SIZES[input.value]],
        "text size",
      );
    case "setToggle": {
      if (input.setting === "increaseContrast") {
        const state = input.value ? "enabled" : "disabled";
        return yield* simctl(host, udid, "ui", ["increase_contrast", state], "increase contrast");
      }
      const option = IOS_AX_OPTIONS[input.setting];
      if (option === undefined) return yield* unsupported(input.setting, "ios");
      return yield* axSettings(host, udid, ["set", option, input.value ? "on" : "off"]);
    }
    case "setLocation":
      return yield* simctl(
        host,
        udid,
        "location",
        ["set", `${input.latitude},${input.longitude}`],
        "location",
      );
    case "clearLocation":
      return yield* simctl(host, udid, "location", ["clear"], "location");
    case "setPermission": {
      if (input.permission === "notifications") {
        const cli = host.helpers.serveSimCli;
        if (cli === null) {
          return yield* new DeviceActionUnavailableError({
            operation: "notification permission",
            platform: "ios",
            reason: "helper_missing",
          });
        }
        const args = [cli, "permissions", input.decision, "notifications", input.appId, "-d", udid];
        return yield* host.run(host.nodePath, args).pipe(Effect.flatMap(succeeded("permission")));
      }
      const service = IOS_PRIVACY_SERVICES[input.permission];
      if (service === undefined) return yield* unsupported(input.permission, "ios");
      return yield* simctl(
        host,
        udid,
        "privacy",
        [input.decision, service, input.appId],
        "permission",
      );
    }
    case "openUrl":
      return yield* simctl(host, udid, "openurl", [input.url], "open url");
    case "launchApp":
      return yield* simctl(host, udid, "launch", [input.appId], "launch");
    case "terminateApp":
      return yield* simctl(host, udid, "terminate", [input.appId], "terminate");
    case "sendPush":
      return yield* simctl(
        host,
        udid,
        "push",
        [input.appId, "-"],
        "push",
        pushPayload(input.payload),
      );
  }
});

const runAndroid = Effect.fn("DeviceActions.runAndroid")(function* (
  host: DeviceActionHost,
  serial: string,
  input: DeviceActionInput,
) {
  const shell = (args: ReadonlyArray<string>, op: string) => adbShell(host, serial, args, op);
  switch (input.type) {
    case "setAppearance":
      return yield* shell(
        ["cmd", "uimode", "night", input.value === "dark" ? "yes" : "no"],
        "appearance",
      );
    case "setTextSize":
      return yield* shell(
        ["settings", "put", "system", "font_scale", ANDROID_TEXT_SIZES[input.value]],
        "text size",
      );
    case "setToggle": {
      if (input.setting === "reduceMotion") {
        for (const key of ANDROID_ANIMATION_KEYS) {
          yield* shell(
            ["settings", "put", "global", key, input.value ? "0" : "1"],
            "reduce motion",
          );
        }
        return "";
      }
      if (input.setting !== "networkEnabled") return yield* unsupported(input.setting, "android");
      const state = input.value ? "enable" : "disable";
      yield* shell(["svc", "wifi", state], "network");
      return yield* shell(["svc", "data", state], "network");
    }
    case "setLocation":
      return yield* adb(
        host,
        serial,
        ["emu", "geo", "fix", String(input.longitude), String(input.latitude)],
        "location",
      );
    case "setPermission": {
      const permissions = ANDROID_PERMISSIONS[input.permission];
      if (permissions === undefined) return yield* unsupported(input.permission, "android");
      const verb = input.decision === "grant" ? "grant" : "revoke";
      const results = yield* Effect.forEach(permissions, (permission) =>
        shell(["pm", verb, input.appId, permission], "permission").pipe(Effect.result),
      );
      const failure = results.find((result) => result._tag === "Failure");
      if (failure !== undefined && !results.some((result) => result._tag === "Success")) {
        return yield* failure.failure;
      }
      return "";
    }
    case "openUrl":
      return yield* shell(
        ["am", "start", "-a", "android.intent.action.VIEW", "-d", input.url],
        "open url",
      );
    case "launchApp":
      return yield* shell(
        ["monkey", "-p", input.appId, "-c", "android.intent.category.LAUNCHER", "1"],
        "launch",
      );
    case "terminateApp":
      return yield* shell(["am", "force-stop", input.appId], "terminate");
    case "clearLocation":
    case "sendPush":
      return yield* unsupported(input.type, "android");
  }
});

export const runDeviceAction = (
  host: DeviceActionHost,
  platform: DevicePlatform,
  deviceId: string,
  input: DeviceActionInput,
): Effect.Effect<void, DeviceOperationError | DeviceActionUnavailableError> =>
  (platform === "ios" ? runIos(host, deviceId, input) : runAndroid(host, deviceId, input)).pipe(
    Effect.asVoid,
  );

const quiet = <A, E>(effect: Effect.Effect<A, E>) =>
  effect.pipe(Effect.orElseSucceed((): A | null => null));

export const textSizeFromIos = (category: string): DeviceTextSize => {
  if (category.startsWith("accessibility")) return "extra-large";
  if (category === "extra-small" || category === "small" || category === "medium") return "small";
  return category.startsWith("extra") ? "large" : "default";
};

export const textSizeFromAndroid = (scale: number): DeviceTextSize => {
  if (scale <= 0.9) return "small";
  if (scale >= 1.25) return "extra-large";
  return scale >= 1.1 ? "large" : "default";
};

const onOff = (value: string | undefined) =>
  value === "on" ? true : value === "off" ? false : undefined;

const definedToggles = (entries: ReadonlyArray<readonly [DeviceToggle, boolean | undefined]>) => {
  const toggles: Partial<Record<DeviceToggle, boolean>> = {};
  for (const [key, value] of entries) if (value !== undefined) toggles[key] = value;
  return toggles satisfies DeviceToggleState;
};

const readIos = Effect.fn("DeviceActions.readIos")(function* (
  host: DeviceActionHost,
  udid: string,
) {
  const ui = (option: string) =>
    quiet(
      simctl(host, udid, "ui", [option], option).pipe(
        Effect.map((out) => out.trim().toLowerCase()),
      ),
    );
  const [appearance, contentSize, contrast, axRaw] = yield* Effect.all(
    [
      ui("appearance"),
      ui("content_size"),
      ui("increase_contrast"),
      quiet(axSettings(host, udid, ["status"])),
    ],
    { concurrency: 4 },
  );
  const ax = axRaw === null ? undefined : decodeAxStatus(axRaw.trim());
  const status = ax?._tag === "Some" ? ax.value : {};

  return {
    foregroundApp: null,
    appearance: appearance === "light" || appearance === "dark" ? appearance : null,
    textSize: contentSize ? textSizeFromIos(contentSize) : null,
    toggles: definedToggles([
      ["increaseContrast", contrast === null ? undefined : contrast === "enabled"],
      ["reduceMotion", onOff(status["reduce-motion"])],
      ["reduceTransparency", onOff(status["reduce-transparency"])],
      ["showBorders", onOff(status["show-borders"])],
      ["voiceOver", onOff(status.voiceover)],
    ]),
  } satisfies DeviceDetailReading;
});

const FOCUS_PATTERN = /m(?:CurrentFocus|FocusedApp)=\w+\{[^ ]+ u\d+ ([^/ }]+)\//;

const readAndroid = Effect.fn("DeviceActions.readAndroid")(function* (
  host: DeviceActionHost,
  serial: string,
) {
  const shell = (args: ReadonlyArray<string>) =>
    quiet(adbShell(host, serial, args, args[0] ?? "shell").pipe(Effect.map((out) => out.trim())));
  const [night, fontScale, animator, wifi, windows] = yield* Effect.all(
    [
      shell(["cmd", "uimode", "night"]),
      shell(["settings", "get", "system", "font_scale"]),
      shell(["settings", "get", "global", "animator_duration_scale"]),
      shell(["settings", "get", "global", "wifi_on"]),
      shell(["dumpsys", "window"]),
    ],
    { concurrency: 5 },
  );
  const scale = fontScale !== null && fontScale !== "null" ? Number(fontScale) : Number.NaN;
  const focused = windows === null ? null : FOCUS_PATTERN.exec(windows);

  return {
    foregroundApp: focused?.[1] ? { id: focused[1] } : null,
    appearance: night?.includes("yes") ? "dark" : night?.includes("no") ? "light" : null,
    textSize: Number.isFinite(scale) ? textSizeFromAndroid(scale) : null,
    toggles: definedToggles([
      [
        "reduceMotion",
        animator === null || animator === "null" ? undefined : Number(animator) === 0,
      ],
      ["networkEnabled", wifi === "1" ? true : wifi === "0" ? false : undefined],
    ]),
  } satisfies DeviceDetailReading;
});

export const readDeviceDetail = (
  host: DeviceActionHost,
  platform: DevicePlatform,
  deviceId: string,
): Effect.Effect<DeviceDetailReading> =>
  platform === "ios" ? readIos(host, deviceId) : readAndroid(host, deviceId);
