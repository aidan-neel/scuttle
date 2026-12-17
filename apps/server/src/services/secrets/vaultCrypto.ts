import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { SavedSecretSummary } from "@scuttle/contracts";
import * as Schema from "effect/Schema";

const VERSION = 1;
const ALGORITHM = "aes-256-gcm";
const authTagLength = 16;

const EncryptedEntry = Schema.Struct({
  summary: SavedSecretSummary,
  iv: Schema.String.check(Schema.isPattern(/^[a-f0-9]{24}$/)),
  tag: Schema.String.check(Schema.isPattern(/^[a-f0-9]{32}$/)),
  ciphertext: Schema.String.check(Schema.isBase64(), Schema.isMinLength(1)),
});
export type EncryptedEntry = typeof EncryptedEntry.Type;

export const VaultFile = Schema.Struct({
  version: Schema.Literal(VERSION),
  entries: Schema.Array(EncryptedEntry),
});

const aad = ({ id, name, label, masked, createdAt, updatedAt, lastUsedAt }: SavedSecretSummary) =>
  Buffer.from(JSON.stringify([VERSION, id, name, label, masked, createdAt, updatedAt, lastUsedAt]));

export const encryptSecret = (
  key: Buffer,
  summary: SavedSecretSummary,
  value: string,
): EncryptedEntry => {
  const iv = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength });
  cipher.setAAD(aad(summary));
  const ciphertext = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);

  return {
    summary,
    iv: iv.toString("hex"),
    tag: cipher.getAuthTag().toString("hex"),
    ciphertext: ciphertext.toString("base64"),
  };
};

export const decryptSecret = (key: Buffer, entry: EncryptedEntry) => {
  const decipher = createDecipheriv(ALGORITHM, key, Buffer.from(entry.iv, "hex"), {
    authTagLength,
  });
  decipher.setAAD(aad(entry.summary));
  decipher.setAuthTag(Buffer.from(entry.tag, "hex"));

  return Buffer.concat([decipher.update(entry.ciphertext, "base64"), decipher.final()]).toString(
    "utf8",
  );
};
