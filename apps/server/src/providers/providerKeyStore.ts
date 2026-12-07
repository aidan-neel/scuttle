import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { AntigravityAuthMethod, type ProviderApiKeySummary } from "@scuttle/contracts";
import * as Schema from "effect/Schema";

const KeySink = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("env"), name: Schema.String }),
  Schema.Struct({ kind: Schema.Literal("cli") }),
]);
export type KeySink = typeof KeySink.Type;

const StoredCredential = Schema.Struct({
  secret: Schema.optionalKey(Schema.String),
  masked: Schema.String,
  savedAt: Schema.String,
  sink: KeySink,
  previousAuthMethod: Schema.optionalKey(Schema.NullOr(AntigravityAuthMethod)),
});
export type StoredCredential = typeof StoredCredential.Type;

const CredentialFile = Schema.Record(Schema.String, StoredCredential);
type CredentialFile = typeof CredentialFile.Type;

const decodeCredentialFile = Schema.decodeUnknownOption(CredentialFile);

export const credentialsPath = (dataDir: string): string =>
  NodePath.join(dataDir, "credentials", "provider-credentials.json");

export const maskApiKey = (apiKey: string): string => `••••${apiKey.slice(-4)}`;

const readFile = (dataDir: string): CredentialFile => {
  let raw: string;
  try {
    raw = NodeFS.readFileSync(credentialsPath(dataDir), "utf8");
  } catch {
    return {};
  }
  try {
    const decoded = decodeCredentialFile(JSON.parse(raw));
    return decoded._tag === "Some" ? decoded.value : {};
  } catch {
    return {};
  }
};

const writeFile = (dataDir: string, entries: CredentialFile): void => {
  const target = credentialsPath(dataDir);
  const dir = NodePath.dirname(target);
  NodeFS.mkdirSync(dir, { recursive: true, mode: 0o700 });
  NodeFS.chmodSync(dir, 0o700);

  const temp = `${target}.${NodeCrypto.randomUUID()}.tmp`;
  try {
    NodeFS.writeFileSync(temp, `${JSON.stringify(entries, null, 2)}\n`, { mode: 0o600 });
    NodeFS.chmodSync(temp, 0o600);
    NodeFS.renameSync(temp, target);
  } catch (error) {
    NodeFS.rmSync(temp, { force: true });
    throw error;
  }
  NodeFS.chmodSync(target, 0o600);
};

export const saveCredential = (
  dataDir: string,
  providerId: string,
  input: {
    readonly secret: string | null;
    readonly masked: string;
    readonly sink: KeySink;
    readonly savedAt: string;
    readonly previousAuthMethod?: AntigravityAuthMethod | null;
  },
): void => {
  const { secret, ...rest } = input;
  writeFile(dataDir, {
    ...readFile(dataDir),
    [providerId]: { ...rest, ...(secret === null ? {} : { secret }) },
  });
};

export const removeCredential = (dataDir: string, providerId: string): StoredCredential | null => {
  const { [providerId]: removed, ...remaining } = readFile(dataDir);
  if (removed === undefined) return null;
  writeFile(dataDir, remaining);
  return removed;
};

export const getCredential = (dataDir: string, providerId: string): StoredCredential | null =>
  readFile(dataDir)[providerId] ?? null;

export const getKeySummary = (
  dataDir: string,
  providerId: string,
): ProviderApiKeySummary | null => {
  const entry = getCredential(dataDir, providerId);
  return entry === null ? null : { masked: entry.masked, savedAt: entry.savedAt };
};

export const providerKeyEnv = (dataDir: string, providerId: string): Record<string, string> => {
  const entry = getCredential(dataDir, providerId);
  if (entry?.secret === undefined || entry.sink.kind !== "env") return {};
  return { [entry.sink.name]: entry.secret };
};
