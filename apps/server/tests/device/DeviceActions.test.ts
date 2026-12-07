import { describe, expect, it } from "bun:test";
import { DeviceActionInput } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  type DeviceActionHost,
  readDeviceDetail,
  runDeviceAction,
} from "../../src/services/device/DeviceActions.ts";
import type {
  DeviceCommandResult,
  DeviceRunOptions,
} from "../../src/services/device/DeviceHost.ts";

const UDID = "6F1C2A1B-0000-4000-8000-000000000001";
const SERIAL = "emulator-5554";

interface Call {
  readonly command: string;
  readonly args: ReadonlyArray<string>;
  readonly stdin: string | undefined;
}

const makeHost = (
  respond: (call: Call) => Partial<DeviceCommandResult> = () => ({}),
  helpers: DeviceActionHost["helpers"] = {
    serveSimAxSettings: "/hub/simax/serve-sim-ax-settings",
    serveSimCli: "/hub/serve-sim.js",
  },
) => {
  const calls: Array<Call> = [];
  const host: DeviceActionHost = {
    nodePath: "/usr/local/bin/node",
    helpers,
    run: (command: string, args: ReadonlyArray<string>, options?: DeviceRunOptions) =>
      Effect.sync(() => {
        const call = { command, args, stdin: options?.stdin };
        calls.push(call);
        return { stdout: "", stderr: "", code: 0, ...respond(call) };
      }),
  };
  return { host, calls };
};

const decodeAction = Schema.decodeUnknownSync(DeviceActionInput);

const runIos = async (input: unknown, host = makeHost()) => {
  await Effect.runPromise(runDeviceAction(host.host, "ios", UDID, decodeAction(input)));
  return host.calls;
};

const failureOf = (effect: Effect.Effect<unknown, { readonly _tag: string }>) =>
  Effect.runPromise(Effect.flip(effect));

describe("iOS simulator actions", () => {
  it("sets appearance and text size through xcrun simctl ui", async () => {
    expect(await runIos({ type: "setAppearance", value: "dark" })).toEqual([
      { command: "xcrun", args: ["simctl", "ui", UDID, "appearance", "dark"], stdin: undefined },
    ]);
    expect((await runIos({ type: "setTextSize", value: "large" }))[0]?.args).toEqual([
      "simctl",
      "ui",
      UDID,
      "content_size",
      "extra-extra-large",
    ]);
  });

  it("sets and clears the simulated location", async () => {
    const set = await runIos({ type: "setLocation", latitude: 37.3349, longitude: -122.009 });
    const clear = await runIos({ type: "clearLocation" });

    expect(set[0]?.args).toEqual(["simctl", "location", UDID, "set", "37.3349,-122.009"]);
    expect(clear[0]?.args).toEqual(["simctl", "location", UDID, "clear"]);
  });

  it("grants privacy permissions with simctl and notifications with the serve-sim helper", async () => {
    const camera = await runIos({
      type: "setPermission",
      permission: "camera",
      decision: "grant",
      appId: "com.example.app",
    });
    const notifications = await runIos({
      type: "setPermission",
      permission: "notifications",
      decision: "revoke",
      appId: "com.example.app",
    });

    expect(camera[0]?.args).toEqual([
      "simctl",
      "privacy",
      UDID,
      "grant",
      "camera",
      "com.example.app",
    ]);
    expect(notifications[0]).toEqual({
      command: "/usr/local/bin/node",
      args: [
        "/hub/serve-sim.js",
        "permissions",
        "revoke",
        "notifications",
        "com.example.app",
        "-d",
        UDID,
      ],
      stdin: undefined,
    });
  });

  it("opens deep links and controls apps", async () => {
    const calls = [
      ...(await runIos({ type: "openUrl", url: "myapp://orders/42?tab=1" })),
      ...(await runIos({ type: "launchApp", appId: "com.example.app" })),
      ...(await runIos({ type: "terminateApp", appId: "com.example.app" })),
    ];

    expect(calls.map((call) => call.args)).toEqual([
      ["simctl", "openurl", UDID, "myapp://orders/42?tab=1"],
      ["simctl", "launch", UDID, "com.example.app"],
      ["simctl", "terminate", UDID, "com.example.app"],
    ]);
  });

  it("sends a push payload on stdin, wrapping plain text in an APNs alert", async () => {
    const text = await runIos({ type: "sendPush", appId: "com.example.app", payload: "Hi" });
    const custom = await runIos({
      type: "sendPush",
      appId: "com.example.app",
      payload: { aps: { badge: 3 } },
    });

    expect(text[0]?.args).toEqual(["simctl", "push", UDID, "com.example.app", "-"]);
    expect(JSON.parse(text[0]?.stdin ?? "")).toEqual({ aps: { alert: "Hi" } });
    expect(JSON.parse(custom[0]?.stdin ?? "")).toEqual({ aps: { badge: 3 } });
  });

  it("uses the accessibility helper for toggles simctl cannot set", async () => {
    const calls = await runIos({ type: "setToggle", setting: "reduceMotion", value: true });

    expect(calls[0]?.args).toEqual([
      "simctl",
      "spawn",
      UDID,
      "/hub/simax/serve-sim-ax-settings",
      "set",
      "reduce-motion",
      "on",
    ]);
  });

  it("reports a missing helper instead of running anything", async () => {
    const host = makeHost(undefined, { serveSimAxSettings: null, serveSimCli: null });
    const error = await failureOf(
      runDeviceAction(
        host.host,
        "ios",
        UDID,
        decodeAction({ type: "setToggle", setting: "voiceOver", value: true }),
      ),
    );

    expect(error).toMatchObject({ _tag: "DeviceActionUnavailableError", reason: "helper_missing" });
    expect(host.calls).toEqual([]);
  });

  it("maps a failing simctl call to a command_failed error with its stderr", async () => {
    const host = makeHost(() => ({ code: 2, stderr: "Invalid device: booted" }));
    const error = await failureOf(
      runDeviceAction(
        host.host,
        "ios",
        UDID,
        decodeAction({ type: "openUrl", url: "https://x.test" }),
      ),
    );

    expect(error).toMatchObject({
      _tag: "DeviceOperationError",
      reason: "command_failed",
      detail: "Invalid device: booted",
    });
  });
});

describe("Android emulator actions", () => {
  it("quotes adb shell words the device shell would otherwise split", async () => {
    const host = makeHost();
    await Effect.runPromise(
      runDeviceAction(
        host.host,
        "android",
        SERIAL,
        decodeAction({ type: "openUrl", url: "myapp://a?b=1&c=2" }),
      ),
    );

    expect(host.calls[0]?.args).toEqual([
      "-s",
      SERIAL,
      "shell",
      "am",
      "start",
      "-a",
      "android.intent.action.VIEW",
      "-d",
      "'myapp://a?b=1&c=2'",
    ]);
  });

  it("refuses actions the platform does not support", async () => {
    const host = makeHost();
    const push = await failureOf(
      runDeviceAction(
        host.host,
        "android",
        SERIAL,
        decodeAction({ type: "sendPush", appId: "a.b", payload: "x" }),
      ),
    );
    const network = await failureOf(
      runDeviceAction(
        host.host,
        "ios",
        UDID,
        decodeAction({ type: "setToggle", setting: "networkEnabled", value: false }),
      ),
    );

    expect(push).toMatchObject({ _tag: "DeviceActionUnavailableError", reason: "unsupported" });
    expect(network).toMatchObject({ _tag: "DeviceActionUnavailableError", reason: "unsupported" });
    expect(host.calls).toEqual([]);
  });

  it("reads appearance, text size, toggles, and the focused app", async () => {
    const outputs: Record<string, string> = {
      uimode: "Night mode: yes",
      font_scale: "1.15",
      animator_duration_scale: "0",
      wifi_on: "1",
      dumpsys: "  mCurrentFocus=Window{4f2 u0 com.example.app/com.example.app.MainActivity}",
    };
    const host = makeHost((call) => {
      const key = Object.keys(outputs).find((name) => call.args.includes(name));
      return { stdout: key === undefined ? "" : (outputs[key] ?? "") };
    });
    const detail = await Effect.runPromise(readDeviceDetail(host.host, "android", SERIAL));

    expect(detail).toEqual({
      foregroundApp: { id: "com.example.app" },
      appearance: "dark",
      textSize: "large",
      toggles: { reduceMotion: true, networkEnabled: true },
    });
  });
});

describe("device action input", () => {
  it("rejects app ids and URLs that could smuggle extra arguments", () => {
    const invalid = [
      { type: "launchApp", appId: "-rf" },
      { type: "launchApp", appId: "com.app;reboot" },
      { type: "openUrl", url: "not a url" },
      { type: "setLocation", latitude: 91, longitude: 0 },
      { type: "runShell", command: "ls" },
    ];

    for (const input of invalid) expect(() => decodeAction(input)).toThrow();
  });
});
