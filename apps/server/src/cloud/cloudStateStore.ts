import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import {
  AccountHash,
  CloudProject,
  CloudUser,
  CloudUserId,
  EnvironmentId,
} from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as ServerConfig from "../config.ts";
import { CloudRequestError } from "./cloudErrors.ts";
import { writePrivateJson } from "./writePrivateJson.ts";

const CloudSession = Schema.Struct({
  token: Schema.String,
  issuer: Schema.String,
  user: CloudUser,
  signedInAt: Schema.String,
  accountHash: Schema.NullOr(AccountHash).pipe(Schema.withDecodingDefaultKey(Effect.succeed(null))),
});

const ProjectTombstone = Schema.Struct({ project: CloudProject, pending: Schema.Boolean });
export type ProjectTombstone = typeof ProjectTombstone.Type;

const SeenProject = Schema.Struct({ id: Schema.String, at: Schema.String });
export type SeenProject = typeof SeenProject.Type;

/** Project sync bookkeeping for one account; `seen` and `tombstones` keep deletions from resurrecting. */
const ProjectSyncState = Schema.Struct({
  accountId: Schema.NullOr(Schema.String),
  catalog: Schema.Array(CloudProject),
  syncedAt: Schema.NullOr(Schema.String),
  seen: Schema.Array(SeenProject),
  tombstones: Schema.Array(ProjectTombstone),
});
export type ProjectSyncState = typeof ProjectSyncState.Type;

export const emptyProjectSync = (accountId: string | null): ProjectSyncState => ({
  accountId,
  catalog: [],
  syncedAt: null,
  seen: [],
  tombstones: [],
});

/** Files written before auto-sync existed start with it off, so an upgrade never overwrites local settings unasked. */
const CloudStateFile = Schema.Struct({
  autoPair: Schema.optionalKey(
    Schema.Struct({
      server: Schema.String,
      accountId: CloudUserId,
      environmentId: Schema.NullOr(EnvironmentId),
    }),
  ),
  session: Schema.optionalKey(CloudSession),
  sync: Schema.Struct({
    enabled: Schema.Boolean.pipe(Schema.withDecodingDefaultKey(Effect.succeed(false))),
    version: Schema.NullOr(Schema.Number),
    lastSyncedAt: Schema.NullOr(Schema.String),
  }),
  telemetry: Schema.Struct({ enabled: Schema.Boolean }),
  install: Schema.Struct({ id: Schema.String, createdAt: Schema.String }),
  projects: ProjectSyncState.pipe(
    Schema.withDecodingDefaultKey(Effect.succeed(emptyProjectSync(null))),
  ),
});
export type CloudState = typeof CloudStateFile.Type;

const decodeStateFile = Schema.decodeUnknownOption(CloudStateFile);

const defaultState = (telemetryEnabled: boolean): CloudState => ({
  sync: { enabled: true, version: null, lastSyncedAt: null },
  telemetry: { enabled: telemetryEnabled },
  install: { id: crypto.randomUUID(), createdAt: new Date().toISOString() },
  projects: emptyProjectSync(null),
});

const INSTALL_ID_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

type StateFileRead =
  | { readonly kind: "missing" }
  | { readonly kind: "unreadable" }
  | { readonly kind: "ok"; readonly state: CloudState };

const readStateFile = (path: string): StateFileRead => {
  let text: string;
  try {
    text = NodeFS.readFileSync(path, "utf8");
  } catch (error) {
    const missing = error instanceof Error && "code" in error && error.code === "ENOENT";
    return missing ? { kind: "missing" } : { kind: "unreadable" };
  }

  try {
    const decoded = decodeStateFile(JSON.parse(text));
    return decoded._tag === "Some" ? { kind: "ok", state: decoded.value } : { kind: "unreadable" };
  } catch {
    return { kind: "unreadable" };
  }
};

/** A file we can't read may hold an opt-out, so telemetry stays off until the user picks again. */
const initialState = (read: StateFileRead): CloudState => {
  if (read.kind === "ok") return read.state;

  return defaultState(read.kind === "missing");
};

type SessionCleanup = (
  session: NonNullable<CloudState["session"]>,
) => Effect.Effect<void, CloudRequestError>;

type StateListener = (state: CloudState) => void;

export class CloudStateStore extends Context.Service<
  CloudStateStore,
  {
    readonly get: () => CloudState;
    readonly update: (
      change: (state: CloudState) => CloudState,
    ) => Effect.Effect<CloudState, CloudRequestError>;
    readonly setSessionCleanup: (cleanup: SessionCleanup) => void;
    readonly cleanupSession: SessionCleanup;
    readonly subscribe: (listener: StateListener) => () => void;
    /** The anonymous install id for `at`, rotated when it is older than 30 days. Never throws. */
    readonly installIdAt: (at: Date) => string;
  }
>()("scuttle/server/cloud/CloudStateStore") {}

/** Not `cloud.json`: the data dir can be `~/.scuttle`, where the CLI keeps its own `cloud.json`. */
export const cloudStatePath = (dataDir: string) => NodePath.join(dataDir, "cloud-account.json");

export const makeStateStore = (path: string) => {
  const loaded = readStateFile(path);
  let current = initialState(loaded);
  let persisted = loaded.kind === "ok";
  let cleanupSession: SessionCleanup = () => Effect.void;
  const listeners = new Set<StateListener>();

  const commit = (next: CloudState) => {
    if (persisted && JSON.stringify(next) === JSON.stringify(current)) return;
    writePrivateJson(path, next);
    current = next;
    persisted = true;
    for (const listener of listeners) listener(next);
  };

  const update = (change: (state: CloudState) => CloudState) =>
    Effect.try({
      try: () => {
        commit(change(current));
        return current;
      },
      catch: () =>
        new CloudRequestError({
          status: 500,
          detail: `Scuttle could not save its Scuttle Connect settings at ${path}. Check that the folder is writable.`,
        }),
    });

  const installIdAt = (at: Date) => {
    const { install } = current;
    const age = at.getTime() - Date.parse(install.createdAt);
    const stale = Number.isNaN(age) || age > INSTALL_ID_LIFETIME_MS;
    if (!stale && persisted) return install.id;

    const next = stale ? { id: crypto.randomUUID(), createdAt: at.toISOString() } : install;
    try {
      commit({ ...current, install: next });
    } catch {
      current = { ...current, install: next };
    }

    return next.id;
  };

  return CloudStateStore.of({
    get: () => current,
    update,
    setSessionCleanup: (cleanup) => {
      cleanupSession = cleanup;
    },
    cleanupSession: (session) => cleanupSession(session),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    installIdAt,
  });
};

export const layer = Layer.effect(
  CloudStateStore,
  Effect.gen(function* () {
    const config = yield* ServerConfig.ServerConfig;
    return makeStateStore(cloudStatePath(config.dataDir));
  }),
);
