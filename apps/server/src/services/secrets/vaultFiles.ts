import { randomBytes, randomUUID } from "node:crypto";
import * as fs from "node:fs/promises";
import { join } from "node:path";
import { prepareSecretDirectory } from "./secretFiles.ts";
import * as Schema from "effect/Schema";
import { VaultFile, type EncryptedEntry } from "./vaultCrypto.ts";

const decode = Schema.decodeUnknownSync(Schema.fromJsonString(VaultFile));
const MAX_BYTES = 16 * 1024 * 1024;

const readPrivateFile = async (path: string, maxBytes: number) => {
  const stat = await fs.lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return null;
    throw error;
  });
  if (!stat) return null;
  if (!stat.isFile() || stat.size > maxBytes) throw new Error("Invalid vault file.");
  await fs.chmod(path, 0o600);

  return fs.readFile(path);
};

export const vaultFiles = (dataDir: string) => {
  const dir = join(dataDir, "secrets");
  const file = join(dir, "vault.enc.json");
  const keyFile = join(dir, "vault.key");

  const read = async () => {
    const raw = await readPrivateFile(file, MAX_BYTES);

    return raw === null ? [] : decode(raw.toString("utf8")).entries;
  };

  const loadKey = async (allowCreate: boolean) => {
    const key = await readPrivateFile(keyFile, 32);
    if (key?.length === 32) return key;
    if (key !== null || !allowCreate) throw new Error("Missing or invalid vault key.");

    const generated = randomBytes(32);
    await fs.writeFile(keyFile, generated, { flag: "wx", mode: 0o600 });

    return generated;
  };

  const write = async (entries: ReadonlyArray<EncryptedEntry>) => {
    const contents = JSON.stringify(VaultFile.make({ version: 1, entries }));
    if (Buffer.byteLength(contents) > MAX_BYTES) throw new Error("Vault size limit exceeded.");

    const temp = `${file}.${randomUUID()}.tmp`;
    try {
      await fs.writeFile(temp, contents, { flag: "wx", mode: 0o600 });
      await fs.rename(temp, file);
    } finally {
      await fs.rm(temp, { force: true });
    }
  };

  return { prepare: () => prepareSecretDirectory(dir), read, loadKey, write };
};
