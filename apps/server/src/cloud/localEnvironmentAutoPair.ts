import { rmSync } from "node:fs";
import { hostname } from "node:os";
import {
  EnvironmentList,
  MachineInfo,
  PairApproveResponse,
  PairPollResponse,
  PairStartResponse,
} from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import type { ServerConfigValues } from "../config.ts";
import type { CloudClient } from "./cloudClient.ts";
import { CloudRequestError, CloudSignedOutError, CloudUnavailableError } from "./cloudErrors.ts";
import type { CloudState, CloudStateStore } from "./cloudStateStore.ts";
import { normalizeCloudUrl } from "./cloudUrl.ts";
import { type CredsSignal, readMachineCreds } from "./machineCreds.ts";
import { reachability } from "./reachability.ts";
import { writePrivateJson } from "./writePrivateJson.ts";

type Session = NonNullable<CloudState["session"]>;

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

  const revoke = (session: Session, id: string) =>
    client
      .requestEmpty({
        baseUrl: session.issuer,
        method: "DELETE",
        path: `/v1/environments/${encodeURIComponent(id)}`,
        token: session.token,
      })
      .pipe(
        Effect.catch((error) =>
          Effect.logWarning(`Could not revoke the Connect environment. ${error.message}`),
        ),
        Effect.tap(() => Effect.sync(forget)),
      );

  const register = Effect.fn("LocalEnvironment.register")(
    function* (session: Session, fresh: boolean, previous: CloudState["autoPair"]) {
      if (!path || !server || store.get().session?.token !== session.token) return;
      const pair = recorded(session);
      if (pair?.environmentId === null) {
        if (!fresh) return;
        yield* store.update(withoutPair);
      }

      const auth = { baseUrl: server, token: session.token };
      const creds = readMachineCreds(path);
      const credsServer = creds && normalizeCloudUrl(creds.server);
      const saved = store.get().autoPair;
      const owned =
        saved?.server === credsServer &&
        saved.accountId === session.user.id &&
        saved.environmentId === creds?.environmentId;

      if (creds && credsServer !== server && !owned) {
        return yield* Effect.logWarning(
          "Preserved an existing machine pairing for another Connect server.",
        );
      }

      if (creds && credsServer === server) {
        if (pair !== previous && pair?.environmentId === creds.environmentId) return;
        const list = yield* client.request(
          { ...auth, method: "GET", path: "/v1/environments" },
          EnvironmentList,
        );
        if (list.environments.some(({ id }) => id === creds.environmentId)) return;
        if (pair?.environmentId === creds.environmentId) {
          return yield* remove(session, { kind: "removed", id: creds.environmentId });
        }
      }

      const localUrl = config.apiBaseUrlRef.url;
      const bound = config.port === 0 && localUrl === initialUrl ? "" : localUrl;
      const direct = reachability(bound, options.reachabilityUrl);
      const name = hostname();
      const platform = process.platform;
      const body = yield* Schema.decodeUnknownEffect(MachineInfo)({
        name: name.slice(0, 100),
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
              return yield* Effect.fail(new Error("Connect did not confirm this machine."));
            }

            if (store.get().session?.token !== session.token)
              return yield* Effect.fail(new CloudSignedOutError());
            const current = readMachineCreds(path);
            if (
              current &&
              (current.server !== creds?.server || current.environmentId !== creds.environmentId)
            ) {
              return yield* Effect.fail(
                new Error("Preserved a pairing changed during Connect registration."),
              );
            }

            const { environmentId, environmentName, accountLogin, machineToken } = result;
            yield* Effect.try({
              try: () =>
                writePrivateJson(path, {
                  server,
                  environmentId,
                  environmentName,
                  accountLogin,
                  machineToken,
                  pairedAt: now().toISOString(),
                }),
              catch: (cause) =>
                cause instanceof Error ? cause : new Error("Could not write cloud.json."),
            });
            yield* store.update((state) => ({
              ...state,
              autoPair: { server, accountId: session.user.id, environmentId },
            }));
            options.signal?.notify();
            forget();
          }),
        ({ environment }, exit) =>
          Exit.isFailure(exit) ? revoke(session, environment.id) : Effect.void,
      );
    },
    Effect.as(false),
    Effect.catch((error) => {
      const transient =
        error instanceof CloudUnavailableError ||
        (error instanceof CloudRequestError && error.status >= 500 && error.status < 600);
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
    if (!id || local()?.environmentId !== id) return;

    if (reason.kind === "signOut") yield* revoke(session, id);
    if (reason.kind === "removed") {
      yield* store.update((state) => ({
        ...state,
        autoPair: { server, accountId: session.user.id, environmentId: null },
      }));
    }

    if (local()?.environmentId !== id) return;
    yield* Effect.try(() => rmSync(path, { force: true })).pipe(
      Effect.catch(() =>
        Effect.logWarning(
          "Could not remove cloud.json. Check the Scuttle home folder permissions.",
        ),
      ),
    );
    options.signal?.notify();
    if (reason.kind !== "removed") yield* store.update(withoutPair);
  });

  return {
    register,
    remove,
    startupRetryMs: options.startupRetryMs ?? [5000, 15000, 45000, 120000],
  };
};
