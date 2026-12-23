import {
  LOCAL_ENVIRONMENT_LABEL,
  type EnvironmentId,
  isSshEnvironmentId,
  type OpenTunnelRequest,
  type OpenTunnelResult,
  type TunnelSnapshot,
} from "@scuttle/contracts";
import type { DevServerId } from "@scuttle/shared/ids";
import { TunnelId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { CloudSyncService } from "../../cloud/CloudSyncService.ts";
import { DeviceService } from "../device/DeviceService.ts";
import { classifySshFailure, sshForwardArgs } from "../device/sshCommand.ts";
import { SshEnvironmentService } from "../environment/ssh/SshEnvironmentService.ts";
import * as EventBus from "../EventBus.ts";
import { DevServerService } from "./DevServerService.ts";
import { resolveLinkedEnvironment } from "./tunnelEnvironment.ts";
import { forwardToLoopback, TunnelProxyError } from "./tunnelProxy.ts";
import { probePort } from "./portProbe.ts";
import {
  reserveLocalPort,
  spawnSshProcess,
  terminateSsh,
  waitForLoopbackPort,
  type SpawnSsh,
  type SshHandle,
} from "./tunnelSsh.ts";
import {
  resolveLoopbackHost,
  tunnelKey,
  tunnelLabel,
  tunnelLocalUrl,
  tunnelProxyPath,
} from "./tunnelTargets.ts";

export const TunnelErrorReason = Schema.Literals([
  "invalid",
  "not-found",
  "forbidden",
  "environment",
  "connect",
]);
export type TunnelErrorReason = typeof TunnelErrorReason.Type;

export class TunnelError extends Schema.TaggedError<TunnelError>()("TunnelError", {
  reason: TunnelErrorReason,
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

/** How to reach a linked environment over SSH, resolved from Scuttle Connect and device host settings. */
export interface TunnelEnvironment {
  readonly id: EnvironmentId;
  readonly name: string;
  readonly ssh: {
    readonly target: string;
    readonly port?: number;
    readonly identityFile?: string;
  };
}

export type TunnelEnvironmentResolver = (
  id: EnvironmentId,
) => Effect.Effect<TunnelEnvironment, TunnelError>;

export class TunnelService extends Context.Service<
  TunnelService,
  {
    readonly open: (input: OpenTunnelRequest) => Effect.Effect<OpenTunnelResult, TunnelError>;
    readonly list: () => Effect.Effect<ReadonlyArray<TunnelSnapshot>>;
    readonly close: (id: TunnelId) => Effect.Effect<void, TunnelError>;
    /** Forwards one HTTP request to the tunnel's loopback endpoint; `path` starts with `/`. */
    readonly proxy: (
      id: TunnelId,
      request: Request,
      path: string,
    ) => Effect.Effect<Response, TunnelError>;
  }
>()("scuttle/server/TunnelService") {}

export interface TunnelServiceOptions {
  readonly resolveEnvironment?: TunnelEnvironmentResolver;
  readonly spawnSsh?: SpawnSsh;
  readonly connectTimeoutMs?: number;
}

type TunnelFields = Omit<Extract<TunnelSnapshot, { status: "open" }>, "status">;

type TunnelState =
  | { readonly status: "connecting" }
  | { readonly status: "open" }
  | { readonly status: "error"; readonly error: string };

interface TunnelEntry {
  readonly fields: TunnelFields;
  readonly key: string;
  readonly target: string | null;
  state: TunnelState;
  handle: SshHandle | null;
}

const snapshotOf = (entry: TunnelEntry): TunnelSnapshot =>
  entry.state.status === "error"
    ? { ...entry.fields, status: "error", error: entry.state.error }
    : { ...entry.fields, status: entry.state.status };

const fail = (reason: TunnelErrorReason, detail: string) =>
  Effect.fail(new TunnelError({ reason, detail }));

const make = (options: TunnelServiceOptions) =>
  Effect.gen(function* () {
    const eventBus = yield* EventBus.EventBus;
    const devServers = yield* DevServerService;
    const spawnSsh = options.spawnSsh ?? spawnSshProcess;
    const connectTimeoutMs = options.connectTimeoutMs ?? 15_000;
    const entries = new Map<TunnelId, TunnelEntry>();

    const publish = (entry: TunnelEntry) =>
      eventBus.publishSync({ kind: "tunnel.updated", tunnel: snapshotOf(entry) });

    const setState = (entry: TunnelEntry, state: TunnelState) => {
      if (entries.get(entry.fields.id) !== entry) return;
      entry.state = state;
      publish(entry);
    };

    const discard = async (entry: TunnelEntry) => {
      entries.delete(entry.fields.id);

      const handle = entry.handle;
      entry.handle = null;
      if (handle !== null) await terminateSsh(handle);
    };

    const resolveDevServerPort = Effect.fn("TunnelService.resolveDevServerPort")(function* (
      id: DevServerId,
    ) {
      const server = yield* devServers.get(id).pipe(
        Effect.mapError(
          (error) =>
            new TunnelError({
              reason: error.reason === "not-found" ? "not-found" : "invalid",
              detail: error.detail,
            }),
        ),
      );
      const port = server.status === "running" || server.status === "starting" ? server.port : null;
      if (port === null) {
        return yield* fail(
          "invalid",
          `Dev server ${server.name} is ${server.status} and has no port to tunnel.`,
        );
      }

      return { port, name: server.name };
    });

    const watchSsh = (entry: TunnelEntry, handle: SshHandle) => {
      void handle.exited.then((code) => {
        if (entry.handle !== handle) return;
        entry.handle = null;

        const detail = classifySshFailure(entry.target ?? "the host", {
          stdout: "",
          stderr: handle.stderr(),
          code,
        });
        setState(entry, { status: "error", error: detail.message });
      });
    };

    const connectSsh = async (entry: TunnelEntry, args: ReadonlyArray<string>) => {
      const handle = spawnSsh(args);
      entry.handle = handle;
      watchSsh(entry, handle);

      const up = await waitForLoopbackPort(
        entry.fields.localPort,
        connectTimeoutMs,
        () => entry.state.status !== "connecting",
      );
      if (entry.state.status !== "connecting") return;
      if (up) return setState(entry, { status: "open" });

      entry.handle = null;
      await terminateSsh(handle);
      setState(entry, {
        status: "error",
        error:
          `ssh did not open the tunnel within ${Math.round(connectTimeoutMs / 1_000)}s. ${handle.stderr().trim()}`.trim(),
      });
    };

    const connectLocal = async (entry: TunnelEntry) => {
      const open = await probePort(entry.fields.remotePort, "127.0.0.1", 1_000);

      setState(
        entry,
        open
          ? { status: "open" }
          : {
              status: "error",
              error: `Nothing is listening on port ${entry.fields.remotePort} on this machine. Start the dev server first.`,
            },
      );
    };

    const open = Effect.fn("TunnelService.open")(function* (input: OpenTunnelRequest) {
      const host = resolveLoopbackHost(input.remoteHost);
      if (host.kind === "forbidden") return yield* fail("forbidden", host.detail);

      if (input.devServerId !== undefined && input.environmentId !== undefined) {
        return yield* fail(
          "invalid",
          "Dev servers run on this machine; omit environmentId when passing devServerId.",
        );
      }

      const dev =
        input.devServerId === undefined ? null : yield* resolveDevServerPort(input.devServerId);
      const remotePort = dev?.port ?? input.remotePort;
      if (remotePort === undefined) {
        return yield* fail("invalid", "Pass remotePort or devServerId to choose what to tunnel.");
      }

      let environment: TunnelEnvironment | null = null;
      if (input.environmentId !== undefined) {
        if (options.resolveEnvironment === undefined) {
          return yield* fail(
            "environment",
            "Linked environments are not available on this server.",
          );
        }
        environment = yield* options.resolveEnvironment(input.environmentId);
      }

      const key = tunnelKey(environment?.id ?? null, remotePort);
      for (const existing of entries.values()) {
        if (existing.key !== key) continue;
        if (existing.state.status !== "error") {
          return { tunnel: snapshotOf(existing), reused: true } satisfies OpenTunnelResult;
        }
        yield* Effect.promise(() => discard(existing));
      }

      const requestedLocal = input.localPort;
      const reservedPort =
        environment === null
          ? remotePort
          : yield* Effect.promise(() => reserveLocalPort(requestedLocal));
      if (reservedPort === null) {
        return yield* fail(
          "invalid",
          `Local port ${requestedLocal} is already in use. Pick another or omit localPort.`,
        );
      }
      const clash = [...entries.values()].some(
        (existing) =>
          existing.fields.localPort === reservedPort && existing.state.status !== "error",
      );
      if (environment !== null && clash) {
        return yield* fail(
          "invalid",
          `Local port ${reservedPort} is already used by another tunnel.`,
        );
      }

      const id = TunnelId.make(`tun_${crypto.randomUUID().replaceAll("-", "").slice(0, 16)}`);
      const environmentName = environment?.name ?? LOCAL_ENVIRONMENT_LABEL;
      const entry: TunnelEntry = {
        fields: {
          id,
          label: input.label ?? dev?.name ?? tunnelLabel(environmentName, remotePort),
          transport: environment === null ? "local" : "ssh",
          environmentId: environment?.id ?? null,
          environmentName,
          devServerId: input.devServerId ?? null,
          remoteHost: host.host,
          remotePort,
          localPort: reservedPort,
          localUrl: tunnelLocalUrl(reservedPort),
          proxyPath: tunnelProxyPath(id),
          openedAt: new Date().toISOString(),
        },
        key,
        target: environment?.ssh.target ?? null,
        state: { status: "connecting" },
        handle: null,
      };
      entries.set(id, entry);
      publish(entry);

      yield* Effect.promise(() =>
        environment === null
          ? connectLocal(entry)
          : connectSsh(
              entry,
              sshForwardArgs(environment.ssh, [{ localPort: reservedPort, remotePort }]),
            ),
      );

      return { tunnel: snapshotOf(entry), reused: false } satisfies OpenTunnelResult;
    });

    const list = () => Effect.sync(() => [...entries.values()].reverse().map(snapshotOf));

    const close = Effect.fn("TunnelService.close")(function* (id: TunnelId) {
      const entry = entries.get(id);
      if (entry === undefined) return yield* fail("not-found", `Tunnel ${id} does not exist.`);

      yield* Effect.promise(() => discard(entry));
      yield* eventBus.publish({ kind: "tunnel.closed", tunnelId: id });
    });

    const proxy = Effect.fn("TunnelService.proxy")(function* (
      id: TunnelId,
      request: Request,
      path: string,
    ) {
      const entry = entries.get(id);
      if (entry === undefined) return yield* fail("not-found", `Tunnel ${id} does not exist.`);
      if (entry.state.status !== "open") {
        return yield* fail("connect", `Tunnel ${entry.fields.label} is ${entry.state.status}.`);
      }

      return yield* Effect.tryPromise({
        try: () => forwardToLoopback(entry.fields.localPort, request, path),
        catch: (cause) =>
          cause instanceof TunnelProxyError
            ? new TunnelError({ reason: cause.reason, detail: cause.detail })
            : new TunnelError({ reason: "connect", detail: "The tunnel request failed." }),
      });
    });

    yield* Effect.addFinalizer(() =>
      Effect.promise(() => Promise.all([...entries.values()].map(discard))).pipe(Effect.asVoid),
    );

    return TunnelService.of({ open, list, close, proxy });
  });

export const layerWith = (options: TunnelServiceOptions = {}) =>
  Layer.effect(TunnelService, make(options));

export const layer = Layer.effect(
  TunnelService,
  Effect.gen(function* () {
    const cloud = yield* CloudSyncService;
    const device = yield* DeviceService;
    const sshEnvironments = yield* SshEnvironmentService;
    const resolveEnvironment: TunnelEnvironmentResolver = Effect.fn(
      "TunnelService.resolveEnvironment",
    )(function* (id: EnvironmentId) {
      if (isSshEnvironmentId(id)) {
        const { environment, ssh } = yield* sshEnvironments
          .get(id)
          .pipe(
            Effect.mapError(
              (error) => new TunnelError({ reason: "environment", detail: error.detail }),
            ),
          );

        return { id, name: environment.name, ssh };
      }
      const { environments } = yield* cloud
        .listEnvironments()
        .pipe(
          Effect.mapError(
            (error) => new TunnelError({ reason: "environment", detail: error.message }),
          ),
        );
      const settings = yield* device.getSettings;
      const outcome = resolveLinkedEnvironment(id, environments, settings.sshHosts);
      if (outcome.kind === "error") return yield* fail(outcome.reason, outcome.detail);

      return outcome.environment;
    });

    return yield* make({ resolveEnvironment });
  }),
);
