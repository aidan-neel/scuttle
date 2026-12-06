import {
  closeSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeSync,
} from "node:fs";
import { join } from "node:path";
import { EnvironmentId } from "@scuttle/contracts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { CliDeps } from "./deps.ts";

export const Creds = Schema.Struct({
  server: Schema.String,
  environmentId: EnvironmentId,
  environmentName: Schema.String,
  accountLogin: Schema.String,
  machineToken: Schema.String,
  pairedAt: Schema.String,
});
export type Creds = typeof Creds.Type;

export type CredsState = { kind: "missing" } | { kind: "invalid" } | { kind: "ok"; creds: Creds };

const decodeCreds = Schema.decodeUnknownOption(Creds);

export const scuttleHome = (deps: CliDeps): string =>
  deps.env.SCUTTLE_HOME || join(deps.homeDir, ".scuttle");

export const credsPath = (deps: CliDeps): string => join(scuttleHome(deps), "cloud.json");

export function readCreds(deps: CliDeps): CredsState {
  let text: string;

  try {
    text = readFileSync(credsPath(deps), "utf8");
  } catch (error) {
    if (isErrno(error, "ENOENT")) return { kind: "missing" };
    return { kind: "invalid" };
  }

  try {
    const decoded = decodeCreds(JSON.parse(text));

    return Option.isSome(decoded) ? { kind: "ok", creds: decoded.value } : { kind: "invalid" };
  } catch {
    return { kind: "invalid" };
  }
}

export function writeCreds(deps: CliDeps, creds: Creds): void {
  const dir = scuttleHome(deps);
  const target = credsPath(deps);
  const temp = `${target}.${crypto.randomUUID()}.tmp`;

  mkdirSync(dir, { recursive: true, mode: 0o700 });

  const fd = openSync(temp, "wx", 0o600);

  try {
    writeSync(fd, `${JSON.stringify(creds, null, 2)}\n`);
    closeSync(fd);
    renameSync(temp, target);
  } catch (error) {
    removeFile(temp);
    throw error;
  }
}

export function removeFile(path: string): void {
  try {
    unlinkSync(path);
  } catch (error) {
    if (!isErrno(error, "ENOENT")) throw error;
  }
}

function isErrno(error: unknown, code: string): boolean {
  return error instanceof Error && "code" in error && error.code === code;
}
