import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import {
  type HatchMachine,
  type HatchMachineInput,
  type HatchSizeList,
  type HatchStatus,
  SshEnvironmentInput,
} from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FiberHandle from "effect/FiberHandle";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as ServerConfig from "../../config.ts";
import type { DeviceCommandRunner } from "../device/DeviceHost.ts";
import { makeLocalRunner } from "../device/deviceProcess.ts";
import { sshCommandArgs } from "../device/sshCommand.ts";
import { describeRemoteFailure, INSTALL_COMMAND } from "../environment/ssh/remoteScuttle.ts";
import { SshEnvironmentService } from "../environment/ssh/SshEnvironmentService.ts";
import {
  cleanText,
  type DeviceCode,
  type HatchApi,
  makeHatchApi,
  parseHatchAddress,
  requestDeviceCode,
  requestToken,
} from "./hatchApi.ts";
import { HatchError } from "./hatchError.ts";
import { pinHostKey } from "./hatchHostKey.ts";
import { type HatchConnection, makeHatchStore } from "./hatchStore.ts";

const LOGIN_TIMEOUT_SECONDS = 150;
const MACHINE_TIMEOUT_SECONDS = 20 * 60;
/** Without pipefail a failed download would count as a finished setup. */
const SETUP = `set -o pipefail; ${INSTALL_COMMAND}`;
const PROGRESS: Readonly<Record<string, string>> = {
  cloning: "Cloning the repository",
  "setting-up": "Installing Scuttle",
};

interface Approval {
  readonly address: string;
  readonly userCode: string;
  readonly approvalUrl: string;
}

const approvalPage = (address: string, raw: string): string | null => {
  const url = URL.parse(raw);
  const same = url?.origin === address && url.username === "" && url.password === "";

  return url !== null && same ? url.href : null;
};

/** New for each connection, because hatch refuses a name that another connection holds. */
const computerName = () => {
  const host = NodeOS.hostname()
    .replace(/[^A-Za-z0-9-]+/g, "-")
    .slice(0, 40);

  return `scuttle-${host}-${crypto.randomUUID().slice(0, 8)}`;
};

export interface HatchServiceOptions {
  readonly runner?: DeviceCommandRunner | undefined;
  readonly knownHostsPath?: string | undefined;
  /** How long a second of polling lasts. */
  readonly secondMs?: number | undefined;
}

/** Makes machines on one hatch server and saves them as SSH hosts. */
export class HatchService extends Context.Service<
  HatchService,
  {
    readonly status: () => Effect.Effect<HatchStatus>;
    /** Asks hatch for a code, then waits in the background for the user to approve it. */
    readonly connect: (address: string) => Effect.Effect<HatchStatus, HatchError>;
    /** Forgets the token and key here, and has hatch revoke them. */
    readonly disconnect: () => Effect.Effect<HatchStatus, HatchError>;
    readonly sizes: () => Effect.Effect<HatchSizeList, HatchError>;
    readonly createMachine: (input: HatchMachineInput) => Effect.Effect<HatchStatus, HatchError>;
    /** Goes on with a machine that hatch made but Scuttle couldn't add. */
    readonly retryMachine: () => Effect.Effect<HatchStatus, HatchError>;
  }
>()("scuttle/server/HatchService") {}

export const layer = (options: HatchServiceOptions = {}) =>
  Layer.effect(
    HatchService,
    Effect.gen(function* () {
      const config = yield* ServerConfig.ServerConfig;
      const environments = yield* SshEnvironmentService;
      const runner = options.runner ?? makeLocalRunner(process.env);
      const knownHostsPath =
        options.knownHostsPath ?? ServerConfig.expandHomeDir("~/.ssh/known_hosts");
      const store = makeHatchStore(NodePath.join(config.dataDir, "hatch"), runner);
      const sleepSeconds = (seconds: number) => Effect.sleep(seconds * (options.secondMs ?? 1000));

      let connection = yield* store.read();
      let approval: Approval | null = null;
      let connectError: string | null = null;
      let machine: HatchMachine | null = null;
      const approving = yield* FiberHandle.make();
      const preparing = yield* FiberHandle.make();

      const save = Effect.fn("HatchService.save")(function* (next: HatchConnection) {
        yield* store.write(next);
        connection = next;
      });

      const isUsable = (saved: HatchConnection) =>
        saved.token !== null && Date.parse(saved.expiresAt) > Date.now();

      const current = (): HatchStatus => {
        if (approval !== null) return { kind: "approving", ...approval };
        if (connection === null) return { kind: "disconnected", error: connectError };
        const { address, user } = connection;

        return isUsable(connection)
          ? { kind: "connected", address, user, machine }
          : { kind: "expired", address, error: connectError };
      };

      const withApi = <A>(use: (api: HatchApi) => Effect.Effect<A, HatchError>) =>
        Effect.suspend(() => {
          const saved = connection;
          if (saved === null || saved.token === null || !isUsable(saved)) {
            return Effect.fail(
              new HatchError({ reason: "unauthorized", detail: "Connect to hatch first." }),
            );
          }

          return use(makeHatchApi(saved.address, saved.token)).pipe(
            Effect.tapError((error) =>
              error.reason === "unauthorized" && connection?.token === saved.token
                ? save({ ...connection, token: null })
                : Effect.void,
            ),
          );
        });

      const awaitToken = Effect.fn("HatchService.awaitToken")(function* (
        address: string,
        code: DeviceCode,
      ) {
        let interval = Math.min(60, Math.max(1, code.interval));
        let left = Math.min(1800, code.expires_in);
        while (left > 0) {
          yield* sleepSeconds(interval);
          left -= interval;
          const answer = yield* requestToken(address, code.device_code).pipe(
            Effect.catchIf(
              (error) => error.reason === "unreachable",
              () => Effect.succeed({ error: "slow_down" }),
            ),
          );
          if ("access_token" in answer) return answer;
          if (answer.error === "slow_down") interval += 5;
          else if (answer.error === "access_denied") {
            return yield* new HatchError({
              reason: "refused",
              detail: "The connection was refused on hatch.",
            });
          } else if (answer.error !== "authorization_pending") break;
        }

        return yield* new HatchError({
          reason: "refused",
          detail: "The code expired before it was approved. Connect again.",
        });
      });

      const finishConnecting = Effect.fn("HatchService.finishConnecting")(function* (
        address: string,
        code: DeviceCode,
      ) {
        const { access_token: token, expires_in } = yield* awaitToken(address, code);
        const api = makeHatchApi(address, token);
        yield* Effect.gen(function* () {
          const { user } = yield* api.account();
          yield* api.registerKey(computerName(), yield* store.makeKey());
          yield* store.keepKey();
          const sameServer = connection?.address === address;
          if (!sameServer) machine = null;
          yield* save({
            address,
            user: cleanText(user),
            token,
            expiresAt: new Date(Date.now() + expires_in * 1000).toISOString(),
            machine: sameServer ? (connection?.machine ?? null) : null,
          });
        }).pipe(Effect.onError(() => Effect.ignore(api.disconnect())));
      });

      const connect = Effect.fn("HatchService.connect")(function* (raw: string) {
        const address = parseHatchAddress(raw);
        if (address === null) {
          return yield* new HatchError({
            reason: "invalid",
            detail: "Enter your hatch address, such as https://hatch.example.com.",
          });
        }
        if (connection !== null && isUsable(connection)) {
          return yield* new HatchError({
            reason: "invalid",
            detail: `Scuttle is connected to ${connection.address}. Disconnect it first.`,
          });
        }
        const code = yield* requestDeviceCode(address);
        const approvalUrl = approvalPage(address, code.verification_uri_complete);
        if (approvalUrl === null) {
          return yield* new HatchError({
            reason: "invalid",
            detail: `${address} asks you to sign in at another address. Enter the address hatch itself uses.`,
          });
        }
        yield* FiberHandle.clear(approving);
        approval = { address, userCode: code.user_code, approvalUrl };
        connectError = null;
        yield* FiberHandle.run(
          approving,
          finishConnecting(address, code).pipe(
            Effect.catch((error) =>
              Effect.sync(() => {
                connectError = error.detail;
              }),
            ),
            Effect.ensuring(
              Effect.sync(() => {
                approval = null;
              }),
            ),
          ),
        );

        return current();
      });

      const disconnect = Effect.fn("HatchService.disconnect")(function* () {
        yield* FiberHandle.clear(approving);
        yield* FiberHandle.clear(preparing);
        const saved = connection;
        yield* store.clear();
        connection = null;
        connectError = null;
        machine = null;
        if (saved !== null && saved.token !== null && isUsable(saved)) {
          yield* makeHatchApi(saved.address, saved.token)
            .disconnect()
            .pipe(
              Effect.catch((error) =>
                Effect.sync(() => {
                  if (error.reason === "unauthorized") return;
                  connectError = `Scuttle forgot its token and key, but couldn't revoke them on hatch. Select Disconnect for Scuttle on the Account page of ${saved.address}.`;
                }),
              ),
            );
        }

        return current();
      });

      const setProgress = (name: string, progress: string) => {
        machine = { kind: "creating", name, progress };
      };

      const awaitWorkspace = Effect.fn("HatchService.awaitWorkspace")(function* (name: string) {
        const deadline = Date.now() + MACHINE_TIMEOUT_SECONDS * 1000;
        while (true) {
          const { workspace, ready, blocked, next } = yield* withApi((api) =>
            api.waitForWorkspace(name),
          ).pipe(
            Effect.retry({
              times: 5,
              schedule: Schedule.spaced(5 * (options.secondMs ?? 1000)),
              while: (error) => error.reason === "unreachable",
            }),
          );
          const { state, setupStatus = "" } = workspace;
          // An SSH login wakes a sleeping workspace.
          if (ready || state === "suspended") return;
          if (blocked === true || Date.now() > deadline) {
            return yield* new HatchError({
              reason: "refused",
              detail: `hatch says: ${cleanText(next)}`,
            });
          }
          setProgress(name, PROGRESS[setupStatus] ?? "Starting the machine");
          yield* sleepSeconds(2);
        }
      });

      const decodeHost = Schema.decodeUnknownEffect(SshEnvironmentInput);

      const addHost = Effect.fn("HatchService.addHost")(function* (name: string) {
        const { ssh } = yield* withApi((api) => api.account());
        const host = yield* decodeHost({
          label: name,
          target: `${name}@${ssh.host}`,
          port: ssh.port,
          identityFile: store.keyPath,
          connectOnDemand: true,
        }).pipe(
          Effect.mapError(
            () =>
              new HatchError({
                reason: "invalid",
                detail: "hatch gave an SSH address that Scuttle can't use.",
              }),
          ),
        );
        const saved = yield* environments.list();
        if (saved.some((entry) => entry.ssh.target === host.target)) return;

        yield* pinHostKey(runner, knownHostsPath, ssh);
        // Only the pinned key counts here, whatever the user's ssh config says about host keys.
        const login = yield* runner(
          "ssh",
          [
            ...["-o", "StrictHostKeyChecking=yes"],
            ...["-o", `UserKnownHostsFile="${knownHostsPath}"`],
            ...["-o", "GlobalKnownHostsFile=/dev/null"],
            ...["-o", `ConnectTimeout=${LOGIN_TIMEOUT_SECONDS}`],
            ...sshCommandArgs(host, "true"),
          ],
          { timeoutMs: LOGIN_TIMEOUT_SECONDS * 1000 },
        );
        if (login.code !== 0) {
          const failure = describeRemoteFailure(host.target, login);
          return yield* failure.reason === "host_key_changed" ||
          failure.reason === "host_key_unknown"
            ? new HatchError({
                reason: "refused",
                detail: `${ssh.host} didn't answer with the host key that hatch gives, so Scuttle didn't log in. Ask your hatch administrator.`,
              })
            : failure;
        }
        yield* environments.add(host);
      });

      const prepare = Effect.fn("HatchService.prepare")(function* (name: string) {
        setProgress(name, "Starting the machine");
        yield* FiberHandle.run(
          preparing,
          Effect.gen(function* () {
            yield* awaitWorkspace(name);
            setProgress(name, "Connecting over SSH");
            yield* addHost(name);
            if (connection !== null) yield* save({ ...connection, machine: null });
            machine = null;
          }).pipe(
            Effect.catch((error) =>
              Effect.sync(() => {
                machine = { kind: "failed", name, message: error.detail };
              }),
            ),
          ),
        );
      });

      const sizes = Effect.fn("HatchService.sizes")(function* () {
        const { options: offered } = yield* withApi((api) => api.account());

        return { sizes: offered.sizes ?? [], defaultSize: offered.defaultSize };
      });

      const createMachine = Effect.fn("HatchService.createMachine")(function* (
        input: HatchMachineInput,
      ) {
        if (machine?.kind === "creating") {
          return yield* new HatchError({
            reason: "invalid",
            detail: `Wait until ${machine.name} is ready.`,
          });
        }
        yield* withApi((api) => api.createWorkspace({ ...input, setup: SETUP }));
        if (connection !== null) yield* save({ ...connection, machine: input.name });
        yield* prepare(input.name);

        return current();
      });

      const retryMachine = Effect.fn("HatchService.retryMachine")(function* () {
        if (machine?.kind === "failed") yield* prepare(machine.name);

        return current();
      });

      if (connection !== null && connection.machine !== null) {
        yield* prepare(connection.machine);
      }

      return HatchService.of({
        status: () => Effect.sync(current),
        connect,
        disconnect,
        sizes,
        createMachine,
        retryMachine,
      });
    }),
  );
