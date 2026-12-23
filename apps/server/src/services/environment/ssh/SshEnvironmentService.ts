import {
  EnvironmentId,
  SSH_ENVIRONMENT_ID_PREFIX,
  type SshConfigHost,
  type SshEnvironment,
  type SshEnvironmentFailureReason,
  type SshEnvironmentState,
  type SshHostInput,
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
import { openSshSession } from "./sshSession.ts";

const RECONNECT_DELAY = "1 second";
const RETRY_DELAY = "30 seconds";
const SETTLE_TIMEOUT = "20 seconds";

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
  readonly rttMs: number;
}

type Connection = { readonly state: SshEnvironmentState; readonly endpoint: SshEndpoint | null };

const CONNECTING: Connection = { state: { kind: "connecting" }, endpoint: null };

export interface SshEnvironmentServiceOptions {
  readonly runner?: DeviceCommandRunner | undefined;
  readonly spawnSsh?: SpawnSsh | undefined;
  readonly sshConfigPath?: string | undefined;
}

/** Keeps a tunnel open to every saved SSH host and starts Scuttle there when it isn't running. */
export class SshEnvironmentService extends Context.Service<
  SshEnvironmentService,
  {
    readonly list: () => Effect.Effect<ReadonlyArray<SshEnvironment>>;
    /** Hosts in the ssh config that aren't saved yet. */
    readonly configHosts: () => Effect.Effect<ReadonlyArray<SshConfigHost>>;
    readonly get: (id: EnvironmentId) => Effect.Effect<SshEnvironment, SshEnvironmentError>;
    /** Checks the host over ssh first, so a saved environment has worked at least once. */
    readonly add: (input: SshHostInput) => Effect.Effect<SshEnvironment, SshEnvironmentError>;
    readonly update: (
      id: EnvironmentId,
      input: SshHostInput,
    ) => Effect.Effect<SshEnvironment, SshEnvironmentError>;
    readonly remove: (id: EnvironmentId) => Effect.Effect<void, SshEnvironmentError>;
    readonly reconnect: (id: EnvironmentId) => Effect.Effect<SshEnvironment, SshEnvironmentError>;
    /** The local end of the tunnel, after waiting for a connection attempt in progress. */
    readonly endpoint: (id: EnvironmentId) => Effect.Effect<SshEndpoint, SshEnvironmentError>;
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
      const connections = new Map<EnvironmentId, Connection>();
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

      const holdSession = Effect.fn("SshEnvironmentService.holdSession")(function* (
        record: SshEnvironmentRecord,
      ) {
        const session = yield* openSshSession(record.ssh, { runner, spawnSsh });
        const { baseUrl, rttMs, host } = session;
        saveSshEnvironment(db, { ...record, host, lastSeenAt: new Date().toISOString() });
        connections.set(record.id, {
          state: { kind: "connected", rttMs },
          endpoint: { baseUrl, rttMs },
        });
        yield* session.closed;
        connections.set(record.id, CONNECTING);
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
            yield* Effect.sleep(RECONNECT_DELAY);
            continue;
          }

          const reason = error.reason === "not_found" ? "failed" : error.reason;
          connections.set(record.id, {
            state: { kind: "failed", reason, message: error.detail },
            endpoint: null,
          });
          if (NEEDS_USER.has(reason)) return;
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
        ssh: SshHostInput,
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
      const add = Effect.fn("SshEnvironmentService.add")((input: SshHostInput) =>
        save(EnvironmentId.make(`${SSH_ENVIRONMENT_ID_PREFIX}${crypto.randomUUID()}`), input),
      );
      const update = Effect.fn("SshEnvironmentService.update")(function* (
        id: EnvironmentId,
        input: SshHostInput,
      ) {
        const { createdAt } = yield* read(id);

        return yield* save(id, input, createdAt);
      });
      const remove = Effect.fn("SshEnvironmentService.remove")(function* (id: EnvironmentId) {
        yield* read(id);
        yield* FiberMap.remove(supervisors, id);
        deleteSshEnvironment(db, id);
        connections.delete(id);
      });
      const reconnect = Effect.fn("SshEnvironmentService.reconnect")(function* (id: EnvironmentId) {
        const record = yield* read(id);
        yield* connect(record);

        return present(record);
      });

      const endpoint = Effect.fn("SshEnvironmentService.endpoint")(function* (id: EnvironmentId) {
        const { ssh } = yield* read(id);

        return yield* Effect.gen(function* () {
          while (true) {
            const { state, endpoint } = connectionOf(id);
            if (endpoint !== null) return endpoint;
            if (state.kind === "failed") {
              return yield* new SshEnvironmentError({
                reason: state.reason,
                detail: state.message,
              });
            }
            yield* Effect.sleep("100 millis");
          }
        }).pipe(
          Effect.timeoutOrElse({
            duration: SETTLE_TIMEOUT,
            orElse: () =>
              Effect.fail(
                new SshEnvironmentError({
                  reason: "connect",
                  detail: `Still connecting to ${ssh.label}. Try again in a moment.`,
                }),
              ),
          }),
        );
      });

      yield* Effect.forEach(readSshEnvironments(db), connect, { discard: true });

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
