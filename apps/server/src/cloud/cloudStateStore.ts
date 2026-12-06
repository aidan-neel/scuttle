import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { CloudUser } from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as ServerConfig from "../config.ts";
import { CloudRequestError } from "./cloudErrors.ts";

const CloudSession = Schema.Struct({
  token: Schema.String,
  user: CloudUser,
  signedInAt: Schema.String,
});

const CloudStateFile = Schema.Struct({
  cloudUrl: Schema.optionalKey(Schema.String),
  session: Schema.optionalKey(CloudSession),
  sync: Schema.Struct({
    version: Schema.NullOr(Schema.Number),
    lastSyncedAt: Schema.NullOr(Schema.String),
  }),
  telemetry: Schema.Struct({ enabled: Schema.Boolean }),
  install: Schema.Struct({ id: Schema.String, createdAt: Schema.String }),
});
export type CloudState = typeof CloudStateFile.Type;

const decodeStateFile = Schema.decodeUnknownOption(CloudStateFile);

const defaultState = (): CloudState => ({
  sync: { version: null, lastSyncedAt: null },
  telemetry: { enabled: true },
  install: { id: crypto.randomUUID(), createdAt: new Date().toISOString() },
});

const INSTALL_ID_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

const readStateFile = (path: string): CloudState | null => {
  try {
    const parsed: unknown = JSON.parse(NodeFS.readFileSync(path, "utf8"));
    const decoded = decodeStateFile(parsed);
    return decoded._tag === "Some" ? decoded.value : null;
  } catch {
    return null;
  }
};

/** The temp file is opened `wx` with mode 0600, so the token is never readable by others. */
const writeStateFile = (path: string, state: CloudState) => {
  NodeFS.mkdirSync(NodePath.dirname(path), { recursive: true });
  const temp = `${path}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    const fd = NodeFS.openSync(temp, "wx", 0o600);
    try {
      NodeFS.writeSync(fd, JSON.stringify(state, null, 2));
    } finally {
      NodeFS.closeSync(fd);
    }
    NodeFS.renameSync(temp, path);
  } catch (error) {
    NodeFS.rmSync(temp, { force: true });
    throw error;
  }
};

type StateListener = (state: CloudState) => void;

export class CloudStateStore extends Context.Service<
  CloudStateStore,
  {
    readonly get: () => CloudState;
    readonly update: (
      change: (state: CloudState) => CloudState,
    ) => Effect.Effect<CloudState, CloudRequestError>;
    readonly subscribe: (listener: StateListener) => () => void;
    /** The anonymous install id for `at`, rotated when it is older than 30 days. Never throws. */
    readonly installIdAt: (at: Date) => string;
  }
>()("scuttle/server/cloud/CloudStateStore") {}

export const cloudStatePath = (dataDir: string) => NodePath.join(dataDir, "cloud.json");

export const makeStateStore = (path: string) => {
  const loaded = readStateFile(path);
  let current = loaded ?? defaultState();
  let persisted = loaded !== null;
  const listeners = new Set<StateListener>();

  const commit = (next: CloudState) => {
    if (persisted && JSON.stringify(next) === JSON.stringify(current)) return;
    writeStateFile(path, next);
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
          detail: `Scuttle could not save its cloud settings at ${path}. Check that the folder is writable.`,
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
