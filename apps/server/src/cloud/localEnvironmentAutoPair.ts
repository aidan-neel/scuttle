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
import * as Schema from "effect/Schema";
import type { ServerConfigValues } from "../config.ts";
import type { CloudClient } from "./cloudClient.ts";
import type { CloudState, CloudStateStore } from "./cloudStateStore.ts";
import { normalizeCloudUrl } from "./cloudUrl.ts";
import { type CredsSignal, readMachineCreds } from "./machineCreds.ts";
import { reachability } from "./reachability.ts";
import { writePrivateJson } from "./writePrivateJson.ts";

type Session = NonNullable<CloudState["session"]>;

export interface LocalEnvironmentOptions {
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

  const register = Effect.fn("LocalEnvironment.register")(
    function* (session: Session, fresh: boolean, previous: CloudState["autoPair"]) {
      if (!path || !server || store.get().session?.token !== session.token) return;
      const pair = recorded(session);
      if (pair?.environmentId === null) {
        if (!fresh) return;
        yield* store.update(withoutPair);
      }

      const auth = { baseUrl: server, token: session.token };
      const creds = local();
      if (creds) {
        if (pair !== previous && pair?.environmentId === creds.environmentId) return;
        const list = yield* client.request(
          { ...auth, method: "GET", path: "/v1/environments" },
          EnvironmentList,
        );
        if (list.environments.some(({ id }) => id === creds.environmentId)) return;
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
      const { environment } = yield* client.request(
        { ...post, path: "/v1/environments/pair/approve", token: session.token, body: { code } },
        PairApproveResponse,
      );
      forget();

      const result = yield* client.request(
        { ...post, path: "/v1/environments/pair/poll", body: { pollSecret } },
        PairPollResponse,
      );
      if (result.status !== "approved" || environment.id !== result.environmentId) {
        return yield* Effect.logWarning(
          "Connect did not confirm this machine. Sign in again to retry.",
        );
      }

      if (store.get().session?.token !== session.token) return;
      const { environmentId, environmentName, accountLogin, machineToken } = result;
      yield* Effect.try(() =>
        writePrivateJson(path, {
          server,
          environmentId,
          environmentName,
          accountLogin,
          machineToken,
          pairedAt: now().toISOString(),
        }),
      );
      options.signal?.notify();
      forget();
      yield* store.update((state) => ({
        ...state,
        autoPair: { server, accountId: session.user.id, environmentId },
      }));
    },
    Effect.catchCause(() =>
      Effect.logWarning(
        "Could not register this machine with Connect. Restart Scuttle or sign in again to retry.",
      ),
    ),
  );

  const remove = Effect.fn("LocalEnvironment.remove")(function* (
    session: Session,
    removedId?: string,
  ) {
    if (!path || !server) return;
    const pair = recorded(session);
    const id = removedId ?? pair?.environmentId;
    if (!id || local()?.environmentId !== id) return;

    if (removedId !== undefined) {
      yield* store.update((state) => ({
        ...state,
        autoPair: { server, accountId: session.user.id, environmentId: null },
      }));
    }

    yield* Effect.try(() => rmSync(path, { force: true })).pipe(
      Effect.catch(() =>
        Effect.logWarning(
          "Could not remove cloud.json. Check the Scuttle home folder permissions.",
        ),
      ),
    );
    options.signal?.notify();
    if (removedId === undefined) yield* store.update(withoutPair);
  });

  return { register, remove };
};
