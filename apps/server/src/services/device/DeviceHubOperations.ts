import { DeviceId, DevicePlatform } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  boundDetail,
  type DeviceCommandRunner,
  DeviceOperationError,
  type DeviceOperations,
  type HostDevice,
  vendorPrefix,
} from "./DeviceHost.ts";
import { errorText } from "./deviceProcess.ts";

const LIST_TIMEOUT_MS = 40_000;
const BOOT_TIMEOUT_MS = 3 * 60_000;
const SHUTDOWN_TIMEOUT_MS = 45_000;
const SCREENSHOT_TIMEOUT_MS = 20_000;

const SIMCTL_SCREENSHOT_SCRIPT = `f=$(mktemp -t scuttle-shot.XXXXXX) || exit 1
trap 'rm -f "$f"' 0
xcrun simctl io "$1" screenshot --type=png "$f" >/dev/null && base64 < "$f"`;

const HubDevice = Schema.Struct({
  id: DeviceId,
  name: Schema.String,
  version: Schema.String,
  platform: DevicePlatform,
  booted: Schema.Boolean,
  physical: Schema.Boolean,
});
const HubError = Schema.Struct({
  message: Schema.String,
  error: Schema.optionalKey(Schema.String),
});
const HubDeviceList = Schema.Struct({
  simulators: Schema.Array(HubDevice),
  emulators: Schema.Array(HubDevice),
  errors: Schema.optionalKey(Schema.Array(HubError)),
});
const HubActionResult = Schema.Struct({
  ok: Schema.Boolean,
  id: Schema.optionalKey(Schema.String),
  serial: Schema.optionalKey(Schema.String),
  error: Schema.optionalKey(Schema.String),
});

export interface DeviceHubOptions {
  readonly origin: string;
  readonly token: string;
  readonly run: DeviceCommandRunner;
  readonly androidAvailable: Effect.Effect<boolean>;
  readonly fetch?: typeof fetch;
}

const requestFailed = (operation: string) => (cause: unknown) =>
  new DeviceOperationError({ operation, reason: "request_failed", detail: errorText(cause) });

const hubErrorHead = (error: string | undefined) =>
  (error ?? "")
    .split(/\r?\n/)
    .find((line) => line.trim().length > 0)
    ?.trim() ?? "";

export const makeDeviceHubOperations = (options: DeviceHubOptions): DeviceOperations => {
  const { origin, token, run } = options;
  const fetchImpl = options.fetch ?? fetch;

  const request = (path: string, operation: string, timeoutMs: number, init: RequestInit = {}) =>
    Effect.tryPromise({
      try: async () => {
        const response = await fetchImpl(`${origin}${path}`, {
          ...init,
          headers: { ...init.headers, authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (response.ok) return response;
        const body = await response.text().catch(() => "");
        throw new DeviceOperationError({
          operation,
          reason: "hub_rejected",
          detail: boundDetail(`HTTP ${response.status} ${body}`.trim()),
        });
      },
      catch: (cause) =>
        cause instanceof DeviceOperationError ? cause : requestFailed(operation)(cause),
    });

  const json = <A>(
    path: string,
    schema: Schema.Decoder<A>,
    operation: string,
    timeoutMs: number,
    init?: RequestInit,
  ) =>
    request(path, operation, timeoutMs, init).pipe(
      Effect.flatMap((response) =>
        Effect.tryPromise({ try: () => response.json(), catch: requestFailed(operation) }),
      ),
      Effect.flatMap((body) =>
        Schema.decodeUnknownEffect(schema)(body).pipe(
          Effect.mapError(
            (cause) =>
              new DeviceOperationError({
                operation,
                reason: "invalid_payload",
                detail: boundDetail(cause.message),
              }),
          ),
        ),
      ),
    );

  const postAction = (path: string, body: Record<string, string>, operation: string, ms: number) =>
    json(path, HubActionResult, operation, ms, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }).pipe(
      Effect.flatMap((result) =>
        result.ok
          ? Effect.succeed(result)
          : Effect.fail(
              new DeviceOperationError({
                operation,
                reason: "hub_rejected",
                detail: boundDetail(result.error ?? "The device hub refused the request."),
              }),
            ),
      ),
    );

  const listAvds = Effect.gen(function* () {
    if (!(yield* options.androidAvailable)) return [];
    const result = yield* run("emulator", ["-list-avds"], { timeoutMs: 15_000 });
    if (result.code !== 0) return [];

    return result.stdout
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !line.startsWith("INFO"));
  });

  const list: DeviceOperations["list"] = Effect.gen(function* () {
    const hubList = yield* json("/api/devices", HubDeviceList, "list", LIST_TIMEOUT_MS);
    const devices: Array<HostDevice> = [...hubList.simulators, ...hubList.emulators];
    for (const name of yield* listAvds) {
      if (devices.some((device) => device.platform === "android" && device.name === name)) continue;
      devices.push({
        id: DeviceId.make(name),
        name,
        platform: "android",
        version: "Android",
        booted: false,
        physical: false,
      });
    }
    const details = (hubList.errors ?? []).map((error) => {
      const head = hubErrorHead(error.error);
      return boundDetail(head ? `${error.message} ${head}` : error.message, 400);
    });

    return { devices, detail: details.length > 0 ? details.join("\n") : null };
  }).pipe(Effect.withSpan("DeviceHubOperations.list"));

  const boot: DeviceOperations["boot"] = Effect.fn("DeviceHubOperations.boot")(function* (device) {
    if (device.platform === "ios") {
      yield* postAction(
        `${vendorPrefix("ios")}/grid/api/start`,
        { udid: device.id },
        "open",
        BOOT_TIMEOUT_MS,
      );
      return device.id;
    }

    const result = yield* postAction(
      "/api/devices/boot",
      { platform: device.platform, id: device.id, name: device.name },
      "open",
      BOOT_TIMEOUT_MS,
    );
    return result.serial ?? result.id ?? device.id;
  });

  const commandFallback = (operation: string, command: string, args: ReadonlyArray<string>) =>
    run(command, args, { timeoutMs: SHUTDOWN_TIMEOUT_MS }).pipe(
      Effect.flatMap((result) =>
        result.code === 0 || /current state: Shutdown/i.test(result.stderr)
          ? Effect.void
          : Effect.fail(
              new DeviceOperationError({
                operation,
                reason: "command_failed",
                detail: boundDetail(result.stderr.trim() || `exit code ${result.code}`),
              }),
            ),
      ),
    );

  const shutdown: DeviceOperations["shutdown"] = Effect.fn("DeviceHubOperations.shutdown")(
    function* (device) {
      if (device.platform === "ios") {
        yield* postAction(
          `${vendorPrefix("ios")}/grid/api/shutdown`,
          { udid: device.id },
          "shutdown",
          SHUTDOWN_TIMEOUT_MS,
        ).pipe(
          Effect.catch(() =>
            commandFallback("shutdown", "xcrun", ["simctl", "shutdown", device.id]),
          ),
        );
        return;
      }

      yield* postAction(
        "/api/devices/shutdown",
        { platform: device.platform, id: device.id },
        "shutdown",
        SHUTDOWN_TIMEOUT_MS,
      ).pipe(
        Effect.catch((error) =>
          /^emulator-\d+$/.test(device.id)
            ? commandFallback("shutdown", "adb", ["-s", device.id, "emu", "kill"])
            : Effect.fail(error),
        ),
      );
    },
  );

  const simctlScreenshot = (udid: string) =>
    run("sh", ["-c", SIMCTL_SCREENSHOT_SCRIPT, "sh", udid], {
      timeoutMs: SCREENSHOT_TIMEOUT_MS,
    }).pipe(
      Effect.flatMap((capture) =>
        capture.code === 0 && capture.stdout.trim().length > 0
          ? Effect.succeed(new Uint8Array(Buffer.from(capture.stdout, "base64")))
          : Effect.fail(
              new DeviceOperationError({
                operation: "screenshot",
                reason: "command_failed",
                detail: boundDetail(capture.stderr.trim() || `exit code ${capture.code}`),
              }),
            ),
      ),
    );

  const screenshot: DeviceOperations["screenshot"] = (device) =>
    request(
      `${vendorPrefix(device.platform)}/api/screenshot?device=${encodeURIComponent(device.id)}`,
      "screenshot",
      SCREENSHOT_TIMEOUT_MS,
      { method: "POST" },
    ).pipe(
      Effect.flatMap((response) =>
        Effect.tryPromise({
          try: async () => new Uint8Array(await response.arrayBuffer()),
          catch: requestFailed("screenshot"),
        }),
      ),
      Effect.catch((error) =>
        device.platform === "ios" ? simctlScreenshot(device.id) : Effect.fail(error),
      ),
      Effect.withSpan("DeviceHubOperations.screenshot"),
    );

  return { list, boot, shutdown, screenshot };
};
