import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { EnvironmentId } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Schema from "effect/Schema";
import { recordedPairing } from "./cloudStateStore.ts";
import { normalizeCloudUrl } from "./cloudUrl.ts";

const MachineCreds = Schema.Struct({
  server: Schema.String,
  environmentId: EnvironmentId,
  environmentName: Schema.String.check(Schema.isBetweenLength(1, 100)),
  accountLogin: Schema.optionalKey(Schema.String),
  pairedAt: Schema.optionalKey(Schema.String),
  machineToken: Schema.String.check(Schema.isMinLength(1)),
});
export type MachineCreds = typeof MachineCreds.Type;

const decodeCreds = Schema.decodeUnknownOption(MachineCreds);

/** Null under `bun test`, so a test that starts a full server never heartbeats a real pairing. */
export const machineCredsPath = (
  env: NodeJS.ProcessEnv,
  desktopDataDir?: string,
  homeDir = NodeOS.homedir(),
): string | null => {
  if (env.NODE_ENV === "test") return null;
  const home = env.SCUTTLE_HOME?.trim();
  if (home) return NodePath.resolve(home, "cloud.json");

  const shared = NodePath.join(homeDir, ".scuttle", "cloud.json");
  if (!desktopDataDir) return shared;

  const scoped = NodePath.join(desktopDataDir, "cloud.json");
  if (NodeFS.existsSync(scoped)) return scoped;

  const pair = recordedPairing(desktopDataDir);
  if (!pair?.environmentId) return scoped;

  const legacy = readMachineCreds(shared);
  if (
    legacy?.environmentId === pair.environmentId &&
    normalizeCloudUrl(legacy.server) === pair.server
  ) {
    return shared;
  }

  return scoped;
};

type MachineCredsRead =
  | { readonly kind: "missing" }
  | { readonly kind: "unreadable" }
  | { readonly kind: "ok"; readonly creds: MachineCreds };

export const readMachineCredsState = (path: string): MachineCredsRead => {
  try {
    const decoded = decodeCreds(JSON.parse(NodeFS.readFileSync(path, "utf8")));

    return decoded._tag === "Some" ? { kind: "ok", creds: decoded.value } : { kind: "unreadable" };
  } catch (error) {
    const missing = error instanceof Error && "code" in error && error.code === "ENOENT";

    return missing ? { kind: "missing" } : { kind: "unreadable" };
  }
};

export const readMachineCreds = (path: string): MachineCreds | null => {
  const result = readMachineCredsState(path);

  return result.kind === "ok" ? result.creds : null;
};

export const makeCredsSignal = () => {
  let changed = Latch.makeUnsafe();

  const notify = () => {
    changed.openUnsafe();
    changed = Latch.makeUnsafe();
  };

  const watch = (iteration: Effect.Effect<number>) =>
    Effect.forever(
      Effect.gen(function* () {
        const signal = changed;
        const seconds = yield* iteration;
        yield* signal.await.pipe(Effect.timeoutOption(seconds * 1000));
      }),
    );

  return { notify, watch };
};

export type CredsSignal = ReturnType<typeof makeCredsSignal>;
