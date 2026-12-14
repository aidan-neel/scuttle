import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { EnvironmentId } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Schema from "effect/Schema";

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
export const machineCredsPath = (env: NodeJS.ProcessEnv): string | null => {
  if (env.NODE_ENV === "test") return null;
  const home = env.SCUTTLE_HOME?.trim();
  const dir = home ? NodePath.resolve(home) : NodePath.join(NodeOS.homedir(), ".scuttle");

  return NodePath.join(dir, "cloud.json");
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
