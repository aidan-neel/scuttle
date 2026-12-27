import * as NodeFS from "node:fs/promises";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { writePrivateJson } from "../../cloud/writePrivateJson.ts";
import type { DeviceCommandRunner } from "../device/DeviceHost.ts";
import { prepareSecretDirectory } from "../secrets/secretFiles.ts";
import { HatchError } from "./hatchError.ts";

const HatchConnection = Schema.Struct({
  address: Schema.String,
  user: Schema.String,
  /** Null once hatch stopped accepting it. */
  token: Schema.NullOr(Schema.String),
  expiresAt: Schema.String,
  /** The machine being made, so a restart can finish it. */
  machine: Schema.NullOr(Schema.String),
});
export type HatchConnection = typeof HatchConnection.Type;

const decodeConnection = Schema.decodeUnknownOption(Schema.fromJsonString(HatchConnection));

/** The hatch token and SSH key, in a folder only this user can read. */
export const makeHatchStore = (dir: string, runner: DeviceCommandRunner) => {
  const connectionPath = NodePath.join(dir, "connection.json");
  const keyPath = NodePath.join(dir, "id_ed25519");
  const newKeyPath = `${keyPath}.new`;

  const attempt = <A>(run: () => Promise<A>) =>
    Effect.tryPromise({
      try: run,
      catch: () =>
        new HatchError({
          reason: "invalid",
          detail: `Couldn't change the hatch connection in ${dir}. Check that the folder is writable.`,
        }),
    });
  const removeFiles = (...paths: ReadonlyArray<string>) =>
    Promise.all(paths.map((path) => NodeFS.rm(path, { force: true })));

  const read = Effect.fn("HatchStore.read")(() =>
    Effect.promise(async () => {
      const text = await NodeFS.readFile(connectionPath, "utf8").catch(() => null);
      const decoded = decodeConnection(text);

      return decoded._tag === "Some" ? decoded.value : null;
    }),
  );

  const write = Effect.fn("HatchStore.write")((connection: HatchConnection) =>
    attempt(async () => writePrivateJson(connectionPath, connection)),
  );

  /** Returns the public half. The key replaces the last one only once hatch has accepted it. */
  const makeKey = Effect.fn("HatchStore.makeKey")(function* () {
    yield* attempt(async () => {
      await prepareSecretDirectory(dir);
      await removeFiles(newKeyPath, `${newKeyPath}.pub`);
    });
    const made = yield* runner("ssh-keygen", [
      ...["-q", "-t", "ed25519", "-N", "", "-C", "scuttle", "-f", newKeyPath],
    ]);
    if (made.code !== 0) {
      return yield* new HatchError({
        reason: "invalid",
        detail: "Couldn't make an SSH key. Check that ssh-keygen is installed where Scuttle runs.",
      });
    }

    return yield* attempt(async () => (await NodeFS.readFile(`${newKeyPath}.pub`, "utf8")).trim());
  });

  const keepKey = Effect.fn("HatchStore.keepKey")(() =>
    attempt(async () => {
      await NodeFS.rename(newKeyPath, keyPath);
      await removeFiles(`${newKeyPath}.pub`);
    }),
  );

  const clear = Effect.fn("HatchStore.clear")(() =>
    attempt(() => removeFiles(connectionPath, keyPath, newKeyPath, `${newKeyPath}.pub`)),
  );

  return { keyPath, read, write, makeKey, keepKey, clear };
};
