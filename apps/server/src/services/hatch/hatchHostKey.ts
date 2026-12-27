import * as NodeFS from "node:fs/promises";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { DeviceCommandRunner } from "../device/DeviceHost.ts";
import { HatchError } from "./hatchError.ts";

const KEY_LINE = /^(ssh-ed25519|ssh-rsa|ecdsa-sha2-nistp(?:256|384|521)) ([A-Za-z0-9+/]+={0,2})$/;

/** An SSH key in base64 starts with the length and name of its type. */
const isHostKey = (line: string): boolean => {
  const [, type, base64] = KEY_LINE.exec(line) ?? [];
  if (type === undefined || base64 === undefined) return false;
  const key = Buffer.from(base64, "base64");

  return (
    key.toString("base64") === base64 &&
    key.length > type.length + 4 &&
    key.readUInt32BE(0) === type.length &&
    key.toString("latin1", 4, 4 + type.length) === type
  );
};

export const HostKey = Schema.String.check(
  Schema.isMaxLength(4096),
  Schema.makeFilter((line) => isHostKey(line) || "Expected one SSH public host key"),
);

const unusable = (path: string) =>
  new HatchError({
    reason: "invalid",
    detail: `Couldn't read or change ${path}. Check that the file is valid and writable.`,
  });

/** Adds hatch's key to the user's known hosts, which every later login checks, unless it is there. */
export const pinHostKey = Effect.fn("HatchHostKey.pin")(function* (
  runner: DeviceCommandRunner,
  path: string,
  {
    host,
    port,
    hostKey,
  }: { readonly host: string; readonly port: number; readonly hostKey: string },
) {
  const name = port === 22 ? host.toLowerCase() : `[${host.toLowerCase()}]:${port}`;
  const text = yield* Effect.tryPromise({
    try: () =>
      NodeFS.readFile(path, "utf8").catch((error: unknown) => {
        if (error instanceof Error && "code" in error && error.code === "ENOENT") return "";
        throw error;
      }),
    catch: () => unusable(path),
  });

  if (text !== "") {
    const found = yield* runner("ssh-keygen", ["-F", name, "-f", path]);
    if (found.code !== 0 && found.code !== 1) return yield* unusable(path);
    const known = found.stdout
      .split(/\r?\n/)
      .filter((line) => line !== "" && !line.startsWith("#"));
    const matches = known.map((line) => {
      const [, type, base64] = line.split(/\s+/);
      return `${type} ${base64}` === hostKey;
    });
    if (matches.includes(false)) {
      return yield* new HatchError({
        reason: "refused",
        detail: `${path} has another host key for ${name} than hatch gives. If hatch's key changed, run \`ssh-keygen -R '${name}'\` on the machine running this Scuttle server, then try again.`,
      });
    }
    if (matches.length > 0) return;
  }

  yield* Effect.tryPromise({
    try: async () => {
      await NodeFS.mkdir(NodePath.dirname(path), { recursive: true, mode: 0o700 });
      const separator = text === "" || text.endsWith("\n") ? "" : "\n";
      await NodeFS.appendFile(path, `${separator}${name} ${hostKey}\n`, { mode: 0o600 });
    },
    catch: () => unusable(path),
  });
});
