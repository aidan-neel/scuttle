import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { EnvironmentId } from "@scuttle/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

const MachineCreds = Schema.Struct({
  server: Schema.String,
  environmentId: EnvironmentId,
  environmentName: Schema.String.check(Schema.isBetweenLength(1, 100)),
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

/** The pairing the Scuttle CLI saved, or null when there is none or it cannot be read. */
export const readMachineCreds = (path: string): MachineCreds | null => {
  try {
    const decoded = decodeCreds(JSON.parse(NodeFS.readFileSync(path, "utf8")));

    return Option.getOrNull(decoded);
  } catch {
    return null;
  }
};
