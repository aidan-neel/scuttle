import * as NodeCrypto from "node:crypto";
import {
  type DeviceActionInput,
  type DeviceDetail,
  DeviceHostId,
  DeviceId,
  type DeviceRef,
  type DeviceServiceState,
  type DeviceSession,
  type DeviceSettings,
  type DeviceSummary,
  LOCAL_DEVICE_HOST_ID,
  type SshDeviceHostConfig,
  type SshDeviceHostInput,
  type SshDeviceHostTestResult,
  type UpdateDeviceSettingsInput,
} from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as ServerConfig from "../../config.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";
import * as EventBus from "../EventBus.ts";
import { agentDeviceEnvFor, registerAgentDeviceEnv } from "./agentDeviceEnv.ts";
import { readDeviceDetail, runDeviceAction } from "./DeviceActions.ts";
import type { DeviceCommandRunner, DeviceHostOperations, HostDevice } from "./DeviceHost.ts";
import type { HubUpstream } from "./DeviceHubProxy.ts";
import { makeLocalRunner } from "./deviceProcess.ts";
import { readDeviceSettings, writeDeviceSettings } from "./deviceSettingsStore.ts";
import { makeLocalDeviceHost } from "./LocalDeviceHost.ts";
import { makeSshDeviceHost, testSshHost } from "./SshDeviceHost.ts";

export const DeviceErrorReason = Schema.Literals([
  "disabled",
  "not_found",
  "invalid",
  "not_running",
  "host",
  "operation",
  "unsupported",
]);
export type DeviceErrorReason = typeof DeviceErrorReason.Type;

export class DeviceServiceError extends Schema.TaggedError<DeviceServiceError>()(
  "DeviceServiceError",
  { reason: DeviceErrorReason, detail: Schema.String },
) {
  override get message(): string {
    return this.detail;
  }
}

export const DEVICES_DISABLED_MESSAGE =
  "Device support is off. Turn it on in Settings → Devices, then try again.";

export class DeviceService extends Context.Service<
  DeviceService,
  {
    readonly getState: Effect.Effect<DeviceServiceState>;
    readonly getSettings: Effect.Effect<DeviceSettings>;
    readonly updateSettings: (
      input: UpdateDeviceSettingsInput,
    ) => Effect.Effect<DeviceServiceState>;
    readonly listDevices: Effect.Effect<ReadonlyArray<DeviceSummary>, DeviceServiceError>;
    readonly openDevice: (ref: DeviceRef) => Effect.Effect<DeviceSession, DeviceServiceError>;
    readonly shutdownDevice: (ref: DeviceRef) => Effect.Effect<void, DeviceServiceError>;
    readonly getDeviceDetail: (ref: DeviceRef) => Effect.Effect<DeviceDetail, DeviceServiceError>;
    readonly runAction: (
      ref: DeviceRef,
      input: DeviceActionInput,
    ) => Effect.Effect<void, DeviceServiceError>;
    readonly screenshot: (ref: DeviceRef) => Effect.Effect<Uint8Array, DeviceServiceError>;
    readonly testSshHost: (input: SshDeviceHostInput) => Effect.Effect<SshDeviceHostTestResult>;
    readonly addSshHost: (
      input: SshDeviceHostInput,
    ) => Effect.Effect<DeviceServiceState, DeviceServiceError>;
    readonly removeSshHost: (
      hostId: DeviceHostId,
    ) => Effect.Effect<DeviceServiceState, DeviceServiceError>;
    readonly resolveHubUpstream: (
      hostId: string | null,
    ) => Effect.Effect<HubUpstream, DeviceServiceError>;
    readonly agentEnvironment: () => Readonly<Record<string, string>>;
  }
>()("scuttle/server/DeviceService") {}

export interface DeviceServiceOptions {
  readonly makeLocalHost?: ((onChange: () => void) => DeviceHostOperations) | null;
  readonly makeSshHost?: (
    config: SshDeviceHostConfig,
    onChange: () => void,
  ) => DeviceHostOperations;
  readonly sshRunner?: DeviceCommandRunner;
}

const failure = (reason: DeviceErrorReason) => (cause: { readonly message: string }) =>
  new DeviceServiceError({ reason, detail: cause.message });

const sessionKey = (ref: DeviceRef) => `${ref.hostId}\0${ref.deviceId}`;

const make = (options: DeviceServiceOptions) =>
  Effect.gen(function* () {
    const { db } = yield* Sqlite.SqliteDatabase;
    const config = yield* ServerConfig.ServerConfig;
    const eventBus = yield* EventBus.EventBus;
    const env = { ...process.env };
    const sshRunner = options.sshRunner ?? makeLocalRunner(env);

    let settings = readDeviceSettings(db);
    let devices: ReadonlyArray<DeviceSummary> = [];
    const sessions = new Map<string, DeviceSession>();
    const hosts = new Map<string, DeviceHostOperations>();
    let publishScheduled = false;

    const buildState = Effect.gen(function* () {
      const summaries = yield* Effect.forEach([...hosts.values()], (host) => host.summary);
      return {
        settings,
        hosts: summaries,
        devices,
        activeSessions: [...sessions.values()],
      } satisfies DeviceServiceState;
    });

    const publish = () =>
      eventBus.publishSync({ kind: "device.state.updated", state: Effect.runSync(buildState) });

    const onChange = () => {
      if (publishScheduled) return;
      publishScheduled = true;
      queueMicrotask(() => {
        publishScheduled = false;
        publish();
      });
    };

    const makeSsh =
      options.makeSshHost ??
      ((sshConfig: SshDeviceHostConfig, notify: () => void) =>
        makeSshDeviceHost({ config: sshConfig, dataDir: config.dataDir, env, onChange: notify }));
    const makeLocal =
      options.makeLocalHost === undefined
        ? (notify: () => void) =>
            makeLocalDeviceHost({
              dataDir: config.dataDir,
              env,
              platform: process.platform,
              onChange: notify,
            })
        : options.makeLocalHost;

    if (makeLocal !== null) hosts.set(LOCAL_DEVICE_HOST_ID, makeLocal(onChange));
    for (const sshConfig of settings.sshHosts)
      hosts.set(sshConfig.id, makeSsh(sshConfig, onChange));

    const agentEndpoint = () => {
      const order = [...[...sessions.values()].map((session) => session.hostId), ...hosts.keys()];
      for (const hostId of order) {
        const ready = Effect.runSync(hosts.get(hostId)?.current ?? Effect.succeed(null));
        if (ready?.agentDevice) return ready.agentDevice;
      }
      return null;
    };
    const agentEnvironment = () => agentDeviceEnvFor(settings, agentEndpoint());
    registerAgentDeviceEnv(db, agentEnvironment);

    const requireEnabled = Effect.suspend(() =>
      settings.enabled
        ? Effect.void
        : Effect.fail(
            new DeviceServiceError({ reason: "disabled", detail: DEVICES_DISABLED_MESSAGE }),
          ),
    );

    const hostFor = (hostId: string) => {
      const host = hosts.get(hostId);
      return host === undefined
        ? Effect.fail(
            new DeviceServiceError({
              reason: "not_found",
              detail: `Device host "${hostId}" was not found. Add it in Settings → Devices.`,
            }),
          )
        : Effect.succeed(host);
    };

    const startHost = (host: DeviceHostOperations) =>
      host.start({ agent: settings.agentsCanUseDevices }).pipe(Effect.mapError(failure("host")));

    const usable = (host: DeviceHostOperations) =>
      host.summary.pipe(Effect.map((summary) => summary.status !== "unavailable"));

    const listDevices = Effect.gen(function* () {
      yield* requireEnabled;
      const listed: Array<DeviceSummary> = [];
      for (const host of hosts.values()) {
        if (!(yield* usable(host))) continue;
        const result = yield* startHost(host).pipe(
          Effect.flatMap((ready) => ready.devices.list.pipe(Effect.mapError(failure("operation")))),
          Effect.result,
        );
        if (result._tag === "Failure") continue;
        for (const device of result.success.devices) {
          listed.push({ ...device, hostId: host.id, hostLabel: host.label });
        }
      }
      devices = listed;
      publish();

      return devices;
    }).pipe(Effect.withSpan("DeviceService.listDevices"));

    const resolveDevice = Effect.fn("DeviceService.resolveDevice")(function* (ref: DeviceRef) {
      yield* requireEnabled;
      const host = yield* hostFor(ref.hostId);
      const ready = yield* startHost(host);
      const find = () => devices.find((d) => d.hostId === ref.hostId && d.id === ref.deviceId);
      if (find() === undefined) yield* listDevices;
      const cached = find();
      if (cached === undefined) {
        return yield* new DeviceServiceError({
          reason: "not_found",
          detail: `Device "${ref.deviceId}" was not found on ${host.label}. Call the device list again for current ids.`,
        });
      }
      const { hostId: _hostId, hostLabel: _hostLabel, ...device } = cached;
      return { host, ready, device: device satisfies HostDevice };
    });

    const markBooted = (ref: DeviceRef, nextId: DeviceId, booted: boolean) => {
      devices = devices.map((d) =>
        d.hostId === ref.hostId && d.id === ref.deviceId ? { ...d, id: nextId, booted } : d,
      );
    };

    const openDevice = Effect.fn("DeviceService.openDevice")(function* (ref: DeviceRef) {
      const { ready, device } = yield* resolveDevice(ref);
      const bootedId = DeviceId.make(
        yield* ready.devices.boot(device).pipe(Effect.mapError(failure("operation"))),
      );
      markBooted(ref, bootedId, true);
      const session: DeviceSession = {
        hostId: ref.hostId,
        deviceId: bootedId,
        platform: device.platform,
        name: device.name,
        openedAt: new Date().toISOString(),
      };
      sessions.delete(sessionKey(ref));
      sessions.set(sessionKey(session), session);
      publish();

      return session;
    });

    const shutdownDevice = Effect.fn("DeviceService.shutdownDevice")(function* (ref: DeviceRef) {
      const { ready, device } = yield* resolveDevice(ref);
      yield* ready.devices.shutdown(device).pipe(Effect.mapError(failure("operation")));
      sessions.delete(sessionKey(ref));
      markBooted(ref, ref.deviceId, false);
      publish();
    });

    const getDeviceDetail = Effect.fn("DeviceService.getDeviceDetail")(function* (ref: DeviceRef) {
      const { ready, device } = yield* resolveDevice(ref);
      const reading = yield* readDeviceDetail(ready, device.platform, device.id);
      return { hostId: ref.hostId, deviceId: ref.deviceId, platform: device.platform, ...reading };
    });

    const runAction = Effect.fn("DeviceService.runAction")(function* (
      ref: DeviceRef,
      input: DeviceActionInput,
    ) {
      const { ready, device } = yield* resolveDevice(ref);
      yield* runDeviceAction(ready, device.platform, device.id, input).pipe(
        Effect.mapError((error) =>
          error._tag === "DeviceActionUnavailableError"
            ? failure("unsupported")(error)
            : failure("operation")(error),
        ),
      );
    });

    const screenshot = Effect.fn("DeviceService.screenshot")(function* (ref: DeviceRef) {
      const { ready, device } = yield* resolveDevice(ref);
      return yield* ready.devices.screenshot(device).pipe(Effect.mapError(failure("operation")));
    });

    const saveSettings = (next: DeviceSettings) => {
      settings = writeDeviceSettings(db, next);
    };

    const stopAll = Effect.gen(function* () {
      yield* Effect.forEach([...hosts.values()], (host) => host.stop, { discard: true });
      sessions.clear();
      devices = [];
    });

    const restartRunningHosts = Effect.gen(function* () {
      for (const host of hosts.values()) {
        if ((yield* host.current) === null) continue;
        yield* Effect.forkDetach(startHost(host).pipe(Effect.ignore));
      }
    });

    const updateSettings = Effect.fn("DeviceService.updateSettings")(function* (
      input: UpdateDeviceSettingsInput,
    ) {
      const previous = settings;
      saveSettings({
        ...settings,
        ...(input.enabled === undefined ? {} : { enabled: input.enabled }),
        ...(input.agentsCanUseDevices === undefined
          ? {}
          : { agentsCanUseDevices: input.agentsCanUseDevices }),
      });
      if (!settings.enabled && previous.enabled) yield* stopAll;
      if (settings.enabled && settings.agentsCanUseDevices !== previous.agentsCanUseDevices) {
        yield* restartRunningHosts;
      }
      publish();

      return yield* buildState;
    });

    const configFor = (input: SshDeviceHostInput, id: DeviceHostId): SshDeviceHostConfig => ({
      id,
      label: input.label,
      target: input.target,
      ...(input.port === undefined ? {} : { port: input.port }),
      ...(input.identityFile === undefined ? {} : { identityFile: input.identityFile }),
    });

    const addSshHost = Effect.fn("DeviceService.addSshHost")(function* (input: SshDeviceHostInput) {
      const duplicate = settings.sshHosts.find(
        (host) => host.target === input.target && host.port === input.port,
      );
      if (duplicate !== undefined) {
        return yield* new DeviceServiceError({
          reason: "invalid",
          detail: `${input.target} is already added as "${duplicate.label}".`,
        });
      }
      const hostConfig = configFor(
        input,
        DeviceHostId.make(`ssh-${NodeCrypto.randomUUID().slice(0, 8)}`),
      );
      saveSettings({ ...settings, sshHosts: [...settings.sshHosts, hostConfig] });
      hosts.set(hostConfig.id, makeSsh(hostConfig, onChange));
      publish();

      return yield* buildState;
    });

    const removeSshHost = Effect.fn("DeviceService.removeSshHost")(function* (
      hostId: DeviceHostId,
    ) {
      if (!settings.sshHosts.some((host) => host.id === hostId)) {
        return yield* new DeviceServiceError({
          reason: "not_found",
          detail: `SSH device host "${hostId}" was not found.`,
        });
      }
      const host = hosts.get(hostId);
      hosts.delete(hostId);
      if (host !== undefined) yield* host.stop;
      saveSettings({
        ...settings,
        sshHosts: settings.sshHosts.filter((entry) => entry.id !== hostId),
      });
      devices = devices.filter((device) => device.hostId !== hostId);
      for (const [key, session] of sessions) if (session.hostId === hostId) sessions.delete(key);
      publish();

      return yield* buildState;
    });

    const resolveHubUpstream = Effect.fn("DeviceService.resolveHubUpstream")(function* (
      hostId: string | null,
    ) {
      yield* requireEnabled;
      const host = yield* hostFor(hostId ?? LOCAL_DEVICE_HOST_ID);
      const ready = yield* host.current;
      if (ready === null) {
        return yield* new DeviceServiceError({
          reason: "not_running",
          detail: `The device hub on ${host.label} is not running. Open a device to start it.`,
        });
      }
      return ready.hub;
    });

    yield* Effect.addFinalizer(() => stopAll);

    return DeviceService.of({
      getState: buildState,
      getSettings: Effect.sync(() => settings),
      updateSettings,
      listDevices,
      openDevice,
      shutdownDevice,
      getDeviceDetail,
      runAction,
      screenshot,
      testSshHost: (input) =>
        testSshHost(configFor(input, DeviceHostId.make("ssh-test")), config.dataDir, sshRunner),
      addSshHost,
      removeSshHost,
      resolveHubUpstream,
      agentEnvironment,
    });
  });

export const layer = (options: DeviceServiceOptions = {}) =>
  Layer.effect(DeviceService, make(options));
