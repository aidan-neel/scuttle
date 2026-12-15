import { rmSync } from "node:fs";
import { hostname } from "node:os";
import {
  type EnvironmentId,
  EnvironmentList,
  MachineInfo,
  PairApproveResponse,
  PairPollResponse,
  PairStartResponse,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import { desktopBuild, type ServerConfigValues } from "../config.ts";
import type { CloudClient } from "./cloudClient.ts";
import { CloudRequestError, CloudSignedOutError, CloudUnavailableError } from "./cloudErrors.ts";
import type { CloudState, CloudStateStore } from "./cloudStateStore.ts";
import { normalizeCloudUrl } from "./cloudUrl.ts";
import { type CredsSignal, readMachineCreds, readMachineCredsState } from "./machineCreds.ts";
import { reachability } from "./reachability.ts";
import { writePrivateJson } from "./writePrivateJson.ts";

class LocalAutoPairError extends Schema.TaggedError<LocalAutoPairError>()("LocalAutoPairError", {
  message: Schema.String,
}) {}

type Session = NonNullable<CloudState["session"]>;

interface RegistrationRun {
  readonly fresh: boolean;
  observedCredsId: EnvironmentId | null;
  pendingRollbackId: EnvironmentId | null;
}

export interface LocalEnvironmentOptions {
  readonly startupRetryMs?: readonly number[];
  readonly credsPath?: string | null;
  readonly signal?: CredsSignal;
  readonly reachabilityUrl?: string | undefined;
}

const withoutPair = ({ autoPair: _, ...state }: CloudState) => state;

export const makeLocalEnvironment = (
  options: LocalEnvironmentOptions,
  config: ServerConfigValues,
  store: CloudStateStore["Service"],
  client: CloudClient,
  now: () => Date,
  forget: () => void,
  clearSession: (token: string) => Effect.Effect<CloudState, CloudRequestError>,
) => {
  const path = options.credsPath;
  const server = normalizeCloudUrl(config.cloud.url);
  const initialUrl = config.apiBaseUrlRef.url;

  const recorded = (session: Session) => {
    const pair = store.get().autoPair;

    return pair?.server === server && pair.accountId === session.user.id ? pair : undefined;
  };

  const local = () => {
    const creds = path ? readMachineCreds(path) : null;

    return creds && normalizeCloudUrl(creds.server) === server ? creds : null;
  };

  const isTransient = (error: unknown) =>
    error instanceof CloudUnavailableError ||
    (error instanceof CloudRequestError &&
      (error.status === 429 || (error.status >= 500 && error.status < 600)));

  const revoke = (auth: Pick<Session, "issuer" | "token">, id: string, fallbackToken?: string) => {
    const send = (token: string) =>
      client.requestEmpty({
        baseUrl: auth.issuer,
        method: "DELETE",
        path: `/v1/environments/${encodeURIComponent(id)}`,
        token,
      });

    return send(auth.token).pipe(
      Effect.catch((error) => (fallbackToken ? send(fallbackToken) : Effect.fail(error))),
      Effect.as("ok" as const),
      Effect.catch((error) => {
        if (error instanceof CloudRequestError && (error.status === 404 || error.status === 410)) {
          return Effect.succeed("ok" as const);
        }
        const outcome = isTransient(error) ? ("retry" as const) : ("failed" as const);
        return Effect.logWarning(`Could not revoke the Connect environment. ${error.message}`).pipe(
          Effect.as(outcome),
        );
      }),
      Effect.tap(() => Effect.sync(forget)),
    );
  };

  const deleteCredentials = (file: string) =>
    Effect.try(() => rmSync(file, { force: true })).pipe(
      Effect.catch(() =>
        Effect.logWarning(
          "Could not remove cloud.json. Check the Scuttle home folder permissions.",
        ),
      ),
      Effect.tap(() => Effect.sync(() => options.signal?.notify())),
    );

  const optOut = (session: Session, server: string) =>
    store.update((state) => ({
      ...state,
      autoPair: { server, accountId: session.user.id, environmentId: null },
    }));

  const register = Effect.fn("LocalEnvironment.register")(
    function* (session: Session, run: RegistrationRun, initialAttempt: boolean) {
      if (!path || !server || store.get().session?.token !== session.token) return;
      const read = readMachineCredsState(path);
      if (read.kind === "unreadable") {
        return yield* Effect.logWarning(
          "Preserved unreadable cloud.json. Check its JSON and permissions before pairing.",
        );
      }

      let creds = read.kind === "ok" ? read.creds : null;
      if (creds && normalizeCloudUrl(creds.server) !== server) {
        return yield* Effect.logWarning(
          "Preserved an existing machine pairing for another Connect server.",
        );
      }

      const { fresh } = run;
      const prior = store.get().autoPair;
      const pair = recorded(session);
      if (!initialAttempt && run.observedCredsId !== null && read.kind === "missing") {
        const missingId = run.observedCredsId;
        if (pair?.environmentId !== missingId) {
          yield* store.update((state) => ({
            ...state,
            autoPair: { server, accountId: session.user.id, environmentId: missingId },
          }));
        }
        const outcome = yield* revoke(session, missingId);
        if (outcome === "retry") {
          return yield* Effect.fail(new CloudUnavailableError({ cloudUrl: server }));
        }
        yield* optOut(session, server);
        return;
      }

      run.observedCredsId = creds?.environmentId ?? null;
      if (
        creds &&
        !pair &&
        prior?.server === server &&
        prior.environmentId === creds.environmentId
      ) {
        const outcome = yield* revoke(
          { issuer: server, token: creds.machineToken },
          creds.environmentId,
        );
        if (outcome === "retry") {
          return yield* Effect.fail(new CloudUnavailableError({ cloudUrl: server }));
        }
        if (local()?.machineToken !== creds.machineToken) return;
        yield* deleteCredentials(path);
        run.observedCredsId = null;
        if (readMachineCredsState(path).kind !== "missing") return;
        yield* store.update(withoutPair);
        creds = null;
      }

      if (pair?.environmentId === null) {
        if (!initialAttempt || !fresh) return;
        yield* store.update(withoutPair);
      }

      if (!creds && pair?.environmentId) {
        const outcome = yield* revoke(session, pair.environmentId);
        if (outcome === "retry") {
          return yield* Effect.fail(new CloudUnavailableError({ cloudUrl: server }));
        }
        const fromRollback = run.pendingRollbackId === pair.environmentId;
        if (fromRollback) run.pendingRollbackId = null;
        if (!fresh && !fromRollback) {
          yield* optOut(session, server);
          return;
        }
        if (readMachineCredsState(path).kind !== "missing") return;
        yield* store.update(withoutPair);
      }

      if (creds) {
        const owned = pair?.environmentId === creds.environmentId;
        const login = creds.accountLogin?.trim().toLowerCase();
        if (!owned && login && login !== session.user.login.toLowerCase()) {
          return yield* Effect.logWarning(
            "Preserved a manual pairing for another Connect account.",
          );
        }

        const list = yield* client.request(
          { baseUrl: server, token: session.token, method: "GET", path: "/v1/environments" },
          EnvironmentList,
        );
        const id = creds.environmentId;
        if (list.environments.some((environment) => environment.id === id)) return;
        if (!owned && !login) {
          return yield* Effect.logWarning(
            "Preserved a manual pairing with an unknown Connect account.",
          );
        }

        if (local()?.machineToken !== creds.machineToken) return;
        if (!fresh) return yield* remove(session, { kind: "removed", id });
        yield* deleteCredentials(path);
        run.observedCredsId = null;
        if (readMachineCredsState(path).kind !== "missing") return;
        if (owned) yield* store.update(withoutPair);
      }

      const localUrl = config.apiBaseUrlRef.url;
      const bound = config.port === 0 && localUrl === initialUrl ? "" : localUrl;
      const direct = reachability(bound, options.reachabilityUrl);
      const name = hostname();
      const suffix = desktopBuild?.env === "dev" ? " (Dev)" : "";
      const platform = process.platform;
      const body = yield* Schema.decodeUnknownEffect(MachineInfo)({
        name: name.slice(0, 100 - suffix.length) + suffix,
        hostname: name,
        os: ["darwin", "linux", "win32"].includes(platform) ? platform : "other",
        arch: process.arch,
        scuttleVersion: config.version,
        ...(direct ? { reachability: direct } : {}),
      });

      const post = { baseUrl: server, method: "POST" } as const;
      const { code, pollSecret } = yield* client.request(
        { ...post, path: "/v1/environments/pair/start", body },
        PairStartResponse,
      );
      if (store.get().session?.token !== session.token) return;

      let writtenToken: string | undefined;
      const rollback = Effect.fn("LocalEnvironment.rollback")(function* (id: EnvironmentId) {
        const current = local();
        if (current?.environmentId === id && current.machineToken === writtenToken) {
          yield* deleteCredentials(path);
        }

        const outcome = yield* revoke(session, id);
        if (outcome === "retry") {
          run.pendingRollbackId = id;
          yield* store.update((state) => ({
            ...state,
            autoPair: { server, accountId: session.user.id, environmentId: id },
          }));
        }
      });

      yield* Effect.acquireUseRelease(
        client.request(
          { ...post, path: "/v1/environments/pair/approve", token: session.token, body: { code } },
          PairApproveResponse,
        ),
        ({ environment }) =>
          Effect.gen(function* () {
            forget();

            const result = yield* client.request(
              { ...post, path: "/v1/environments/pair/poll", body: { pollSecret } },
              PairPollResponse,
            );
            if (result.status !== "approved" || environment.id !== result.environmentId) {
              return yield* Effect.fail(
                new LocalAutoPairError({ message: "Connect did not confirm this machine." }),
              );
            }

            if (store.get().session?.token !== session.token)
              return yield* Effect.fail(new CloudSignedOutError());
            if (readMachineCredsState(path).kind !== "missing") {
              return yield* Effect.fail(
                new LocalAutoPairError({
                  message: "Preserved a pairing changed during Connect registration.",
                }),
              );
            }

            const { environmentId, environmentName, accountLogin, machineToken } = result;
            yield* Effect.try({
              try: () => {
                writePrivateJson(path, {
                  server,
                  environmentId,
                  environmentName,
                  accountLogin,
                  machineToken,
                  pairedAt: now().toISOString(),
                });
                writtenToken = machineToken;
              },
              catch: () =>
                new LocalAutoPairError({
                  message: "Could not write cloud.json. Check the Scuttle home folder permissions.",
                }),
            });
            yield* store.update((state) => ({
              ...state,
              autoPair: { server, accountId: session.user.id, environmentId },
            }));
            options.signal?.notify();
            forget();
          }),
        ({ environment }, exit) => (Exit.isFailure(exit) ? rollback(environment.id) : Effect.void),
      );
    },
    Effect.as(false),
    (effect, session) =>
      effect.pipe(
        Effect.catchTag("CloudSignedOutError", () =>
          clearSession(session.token).pipe(
            Effect.catch((error) => Effect.logWarning(error.message)),
            Effect.as(false),
          ),
        ),
      ),
    Effect.catch((error) => {
      const transient = isTransient(error);
      return Effect.logWarning(
        `Could not register this machine with Connect. ${error.message}`,
      ).pipe(Effect.as(transient));
    }),
  );

  const remove = Effect.fn("LocalEnvironment.remove")(function* (
    session: Session,
    reason: { kind: "removed"; id: string } | { kind: "signOut" | "deleteAccount" },
  ) {
    if (!path || !server) return;
    const pair = recorded(session);
    const id = reason.kind === "removed" ? reason.id : pair?.environmentId;
    const creds = local();
    if (!id) return;
    if (reason.kind === "removed" && (creds ? creds.environmentId : pair?.environmentId) !== id) {
      return;
    }

    const ownsCreds = creds?.environmentId === id;
    if (reason.kind === "signOut") {
      yield* revoke(session, id, ownsCreds ? creds.machineToken : undefined);
    }
    if (reason.kind === "removed") yield* optOut(session, server);

    if (ownsCreds && creds) {
      const current = local();
      if (current?.environmentId === id && current.machineToken === creds.machineToken) {
        yield* deleteCredentials(path);
      }
    }

    if (reason.kind !== "removed") yield* store.update(withoutPair);

    return true;
  });

  return {
    register,
    remove,
    startupRetryMs: options.startupRetryMs ?? [5000, 15000, 45000, 120000],
  };
};
