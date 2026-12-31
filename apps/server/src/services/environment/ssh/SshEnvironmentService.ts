import {
  EnvironmentId,
  SSH_ENVIRONMENT_ID_PREFIX,
  type SshConfigHost,
  type SshEnvironment,
  type SshEnvironmentFailureReason,
  type SshEnvironmentInput,
  type SshEnvironmentState,
} from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Layer from "effect/Layer";
import { expandHomeDir } from "../../../config.ts";
import { SqliteDatabase } from "../../../persistence/Sqlite.ts";
import type { DeviceCommandRunner } from "../../device/DeviceHost.ts";
import { makeLocalRunner } from "../../device/deviceProcess.ts";
import { type SpawnSsh, spawnSshProcess } from "../../devServers/tunnelSsh.ts";
import { makeRemoteScuttle, SshEnvironmentError } from "./remoteScuttle.ts";
import { readSshConfigHosts } from "./sshConfigHosts.ts";
import {
  deleteSshEnvironment,
  readSshEnvironments,
  saveSshEnvironment,
  type SshEnvironmentRecord,
  toSshEnvironment,
} from "./sshEnvironmentStore.ts";
import { openSshSession, type SshSession } from "./sshSession.ts";

const RECONNECT_DELAY = "1 second";
const RETRY_DELAY = "30 seconds";
const SETTLE_TIMEOUT = "20 seconds";
/** Longer than the login of a host that is waking up. */
const WAKE_SETTLE_TIMEOUT = "3 minutes";
/** Longer than any request timeout, so an unused tunnel never has a request in flight. */
const IDLE_TIMEOUT_MS = 10 * 60_000;

/** Retrying can't fix these, and repeated logins can lock the user out of the host. */
const NEEDS_USER: ReadonlySet<SshEnvironmentFailureReason | "not_found"> = new Set([
  "host_key_unknown",
  "host_key_changed",
  "auth",
  "windows_host",
  "scuttle_missing",
  "port_in_use",
  "start_failed",
]);

export interface SshEndpoint {
  readonly baseUrl: string;
  readonly token?: string | undefined;
  readonly rttMs: number;
}

/**
 * What a caller needs from an on-demand host. `connect` opens the tunnel, `reuse` only keeps an open
 * one open, and `background` does neither, for work Scuttle does on its own. Other hosts are always
 * connected, so it changes nothing there.
 */
export type SshEndpointUse = "connect" | "reuse" | "background";

type Connection = { readonly state: SshEnvironmentState; readonly endpoint: SshEndpoint | null };

const CONNECTING: Connection = { state: { kind: "connecting" }, endpoint: null };
const IDLE: Connection = { state: { kind: "idle" }, endpoint: null };

const isOnDemand = ({ ssh }: SshEnvironmentRecord) => ssh.connectOnDemand === true;

/** A use tries a failed host again, unless the user has to fix it first. */
const canOpen = (state: SshEnvironmentState) =>
  state.kind === "idle" || (state.kind === "failed" && !NEEDS_USER.has(state.reason));

export interface SshEnvironmentServiceOptions {
  readonly runner?: DeviceCommandRunner | undefined;
  readonly spawnSsh?: SpawnSsh | undefined;
  readonly sshConfigPath?: string | undefined;
  readonly idleTimeoutMs?: number | undefined;
}

/**
 * Keeps a tunnel open to every saved SSH host and starts Scuttle there when it isn't running. An
 * on-demand host has one only while it is used.
 */
export class SshEnvironmentService extends Context.Service<
  SshEnvironmentService,
  {
    readonly list: () => Effect.Effect<ReadonlyArray<SshEnvironment>>;
    /** Hosts in the ssh config that aren't saved yet. */
    readonly configHosts: () => Effect.Effect<ReadonlyArray<SshConfigHost>>;
    readonly get: (id: EnvironmentId) => Effect.Effect<SshEnvironment, SshEnvironmentError>;
    /** Checks the host over ssh first, so a saved environment has worked at least once. */
    readonly add: (
      input: SshEnvironmentInput,
    ) => Effect.Effect<SshEnvironment, SshEnvironmentError>;
    readonly update: (
      id: EnvironmentId,
      input: SshEnvironmentInput,
    ) => Effect.Effect<SshEnvironment, SshEnvironmentError>;
    readonly remove: (id: EnvironmentId) => Effect.Effect<void, SshEnvironmentError>;
    readonly reconnect: (id: EnvironmentId) => Effect.Effect<SshEnvironment, SshEnvironmentError>;
    /** The local end of the tunnel, after waiting for a connection attempt in progress. */
    readonly endpoint: (
      id: EnvironmentId,
      use?: SshEndpointUse,
    ) => Effect.Effect<SshEndpoint, SshEnvironmentError>;
  }
>()("scuttle/server/SshEnvironmentService") {}

export const layer = (options: SshEnvironmentServiceOptions = {}) =>
  Layer.effect(
    SshEnvironmentService,
    Effect.gen(function* () {
      const { db } = yield* SqliteDatabase;
      const runner = options.runner ?? makeLocalRunner(process.env);
      const spawnSsh = options.spawnSsh ?? spawnSshProcess;
      const sshConfigPath = options.sshConfigPath ?? expandHomeDir("~/.ssh/config");
      const idleTimeoutMs = options.idleTimeoutMs ?? IDLE_TIMEOUT_MS;
      const connections = new Map<EnvironmentId, Connection>();
      const lastUsedAt = new Map<EnvironmentId, number>();
      const supervisors = yield* FiberMap.make<EnvironmentId>();

      const connectionOf = (id: EnvironmentId) => connections.get(id) ?? CONNECTING;
      const present = (record: SshEnvironmentRecord) =>
        toSshEnvironment(record, connectionOf(record.id).state);

      const read = Effect.fn("SshEnvironmentService.read")(function* (id: EnvironmentId) {
        const record = readSshEnvironments(db).find((entry) => entry.id === id);
        if (record !== undefined) return record;

        return yield* new SshEnvironmentError({
          reason: "not_found",
          detail: "This SSH environment was removed. Add the host again in Settings.",
        });
      });

      const markUsed = (id: EnvironmentId) => lastUsedAt.set(id, Date.now());

      const untilUnused = Effect.fn("SshEnvironmentService.untilUnused")(function* (
        id: EnvironmentId,
        session: SshSession,
      ) {
        while (true) {
          const usedAt = lastUsedAt.get(id) ?? 0;
          yield* Effect.sleep(Math.max(0, usedAt + idleTimeoutMs - Date.now()));
          if (lastUsedAt.get(id) !== usedAt) continue;

          const busy = yield* session.busy;
          if (lastUsedAt.get(id) !== usedAt) continue;
          if (!busy) {
            connections.set(id, IDLE);
            return;
          }
          markUsed(id);
        }
      });

      const holdSession = Effect.fn("SshEnvironmentService.holdSession")(function* (
        record: SshEnvironmentRecord,
      ) {
        const session = yield* openSshSession(record.ssh, { runner, spawnSsh });
        const { baseUrl, token, rttMs, host } = session;
        saveSshEnvironment(db, { ...record, host, lastSeenAt: new Date().toISOString() });
        connections.set(record.id, {
          state: { kind: "connected", rttMs },
          endpoint: { baseUrl, token, rttMs },
        });
        markUsed(record.id);

        const dropped = session.closed.pipe(
          Effect.andThen(
            Effect.sync(() => {
              connections.set(record.id, isOnDemand(record) ? IDLE : CONNECTING);
            }),
          ),
        );
        yield* isOnDemand(record)
          ? Effect.raceFirst(dropped, untilUnused(record.id, session))
          : dropped;
      }, Effect.scoped);

      const supervise = Effect.fn("SshEnvironmentService.supervise")(function* (
        record: SshEnvironmentRecord,
      ) {
        while (true) {
          const error = yield* holdSession(record).pipe(
            Effect.as(null),
            Effect.catch((cause) => Effect.succeed(cause)),
          );
          if (error === null) {
            if (isOnDemand(record)) return;
            yield* Effect.sleep(RECONNECT_DELAY);
            continue;
          }

          const reason = error.reason === "not_found" ? "failed" : error.reason;
          connections.set(record.id, {
            state: { kind: "failed", reason, message: error.detail },
            endpoint: null,
          });
          if (NEEDS_USER.has(reason) || isOnDemand(record)) return;
          yield* Effect.sleep(RETRY_DELAY);
        }
      });

      const connect = Effect.fn("SshEnvironmentService.connect")(function* (
        record: SshEnvironmentRecord,
      ) {
        yield* FiberMap.remove(supervisors, record.id);
        connections.set(record.id, CONNECTING);
        yield* FiberMap.run(supervisors, record.id, supervise(record));
      });

      const save = Effect.fn("SshEnvironmentService.save")(function* (
        id: EnvironmentId,
        ssh: SshEnvironmentInput,
        createdAt?: string,
      ) {
        const host = yield* makeRemoteScuttle(runner, ssh).readFacts();
        const now = new Date().toISOString();
        const record = { id, ssh, host, createdAt: createdAt ?? now, lastSeenAt: now };
        yield* FiberMap.remove(supervisors, id);
        saveSshEnvironment(db, record);
        yield* connect(record);

        return present(record);
      });

      const list = Effect.fn("SshEnvironmentService.list")(() =>
        Effect.sync(() => readSshEnvironments(db).map(present)),
      );
      const configHosts = Effect.fn("SshEnvironmentService.configHosts")(() =>
        Effect.sync(() => {
          const saved = new Set(readSshEnvironments(db).map(({ ssh }) => ssh.target));

          return readSshConfigHosts(sshConfigPath).filter(
            ({ alias, address }) => !saved.has(alias) && !saved.has(address),
          );
        }),
      );
      const get = Effect.fn("SshEnvironmentService.get")((id: EnvironmentId) =>
        read(id).pipe(Effect.map(present)),
      );
      const add = Effect.fn("SshEnvironmentService.add")((input: SshEnvironmentInput) =>
        save(EnvironmentId.make(`${SSH_ENVIRONMENT_ID_PREFIX}${crypto.randomUUID()}`), input),
      );
      const update = Effect.fn("SshEnvironmentService.update")(function* (
        id: EnvironmentId,
        input: SshEnvironmentInput,
      ) {
        const { createdAt } = yield* read(id);

        return yield* save(id, input, createdAt);
      });
      const remove = Effect.fn("SshEnvironmentService.remove")(function* (id: EnvironmentId) {
        yield* read(id);
        yield* FiberMap.remove(supervisors, id);
        deleteSshEnvironment(db, id);
        connections.delete(id);
        lastUsedAt.delete(id);
      });
      const reconnect = Effect.fn("SshEnvironmentService.reconnect")(function* (id: EnvironmentId) {
        const record = yield* read(id);
        yield* connect(record);

        return present(record);
      });

      const endpoint = Effect.fn("SshEnvironmentService.endpoint")(function* (
        id: EnvironmentId,
        use: SshEndpointUse = "connect",
      ) {
        const record = yield* read(id);
        const { label } = record.ssh;
        if (use === "connect" && isOnDemand(record) && canOpen(connectionOf(id).state)) {
          // Set before anything yields, so callers that arrive together share one connection.
          connections.set(id, CONNECTING);
          yield* Effect.uninterruptible(connect(record));
        }

        return yield* Effect.gen(function* () {
          while (true) {
            const { state, endpoint } = connectionOf(id);
            if (endpoint !== null) {
              if (use !== "background") markUsed(id);
              return endpoint;
            }
            if (state.kind === "failed") {
              return yield* new SshEnvironmentError({
                reason: state.reason,
                detail: state.message,
              });
            }
            if (state.kind === "idle") {
              return yield* new SshEnvironmentError({
                reason: "connect",
                detail: `${label} isn't connected. Scuttle connects to it when you use it.`,
              });
            }
            yield* Effect.sleep("100 millis");
          }
        }).pipe(
          Effect.timeoutOrElse({
            duration: isOnDemand(record) ? WAKE_SETTLE_TIMEOUT : SETTLE_TIMEOUT,
            orElse: () =>
              Effect.fail(
                new SshEnvironmentError({
                  reason: "connect",
                  detail: `Still connecting to ${label}. Try again in a moment.`,
                }),
              ),
          }),
        );
      });

      yield* Effect.forEach(
        readSshEnvironments(db),
        (record) =>
          isOnDemand(record)
            ? Effect.sync(() => connections.set(record.id, IDLE))
            : connect(record),
        { discard: true },
      );

      return SshEnvironmentService.of({
        list,
        configHosts,
        get,
        add,
        update,
        remove,
        reconnect,
        endpoint,
      });
    }),
  );
