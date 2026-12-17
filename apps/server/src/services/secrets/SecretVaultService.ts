import { randomUUID } from "node:crypto";
import {
  normalizeVaultName,
  type SavedSecretSummary,
  type SaveSecretInput,
  VaultSecretId,
} from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import { ServerConfig } from "../../config.ts";
import { decryptSecret, encryptSecret, type EncryptedEntry } from "./vaultCrypto.ts";
import { vaultFiles } from "./vaultFiles.ts";

export class SecretVaultError extends Schema.TaggedError<SecretVaultError>()("SecretVaultError", {
  httpStatus: Schema.Number,
  detail: Schema.String,
}) {
  override get message() {
    return this.detail;
  }
}

export class SecretVaultService extends Context.Service<
  SecretVaultService,
  {
    readonly list: () => Effect.Effect<ReadonlyArray<SavedSecretSummary>, SecretVaultError>;
    readonly save: (input: SaveSecretInput) => Effect.Effect<SavedSecretSummary, SecretVaultError>;
    readonly delete: (id: VaultSecretId) => Effect.Effect<void, SecretVaultError>;
    readonly resolveById: (id: VaultSecretId) => Effect.Effect<string, SecretVaultError>;
  }
>()("scuttle/server/SecretVaultService") {}

const findEntry = (entries: ReadonlyArray<EncryptedEntry>, id: VaultSecretId) => {
  const entry = entries.find((item) => item.summary.id === id);
  if (!entry)
    throw new SecretVaultError({
      httpStatus: 404,
      detail: "Secret no longer available. Choose another secret.",
    });

  return entry;
};

const mask = (value: string) => {
  const chars = Array.from(value);

  return chars.length > 12 ? `••••${chars.slice(-4).join("")}` : "••••";
};

export const layer = Layer.effect(
  SecretVaultService,
  Effect.gen(function* () {
    const { dataDir } = yield* ServerConfig;
    const files = vaultFiles(dataDir);
    const lock = yield* Semaphore.make(1);
    let ready = false;

    const transact = <A>(operation: (entries: ReadonlyArray<EncryptedEntry>) => Promise<A>) =>
      Effect.tryPromise({
        try: async () => {
          if (!ready) {
            await files.prepare();
            ready = true;
          }

          return operation(await files.read());
        },
        catch: (error) =>
          error instanceof SecretVaultError
            ? error
            : new SecretVaultError({
                httpStatus: 500,
                detail:
                  "Could not access the vault. Check folder permissions and restore the matching vault and key if damaged.",
              }),
      }).pipe(Effect.uninterruptible, lock.withPermit);

    const list = Effect.fn("SecretVaultService.list")(function* () {
      return yield* transact(async (entries) => entries.map(({ summary }) => summary));
    });

    const save = Effect.fn("SecretVaultService.save")(function* (input: SaveSecretInput) {
      return yield* transact(async (entries) => {
        const name = normalizeVaultName(input.name);
        const previous = entries.find((entry) => entry.summary.name === name)?.summary;
        const now = new Date().toISOString();
        const summary: SavedSecretSummary = {
          id: previous?.id ?? VaultSecretId.make(randomUUID()),
          name,
          label: input.label?.trim() || previous?.label || name,
          masked: mask(input.secret),
          createdAt: previous?.createdAt ?? now,
          updatedAt: now,
          lastUsedAt: null,
        };

        const key = await files.loadKey(entries.length === 0);
        const encrypted = encryptSecret(key, summary, input.secret);
        await files.write([
          ...entries.filter((entry) => entry.summary.id !== summary.id),
          encrypted,
        ]);

        return summary;
      });
    });

    const remove = Effect.fn("SecretVaultService.delete")(function* (id: VaultSecretId) {
      yield* transact(async (entries) => {
        const entry = findEntry(entries, id);
        await files.write(entries.filter((item) => item !== entry));
      });
    });

    const resolveById = Effect.fn("SecretVaultService.resolveById")(function* (id: VaultSecretId) {
      return yield* transact(async (entries) => {
        const entry = findEntry(entries, id);
        const key = await files.loadKey(false);
        const value = decryptSecret(key, entry);
        const summary = { ...entry.summary, lastUsedAt: new Date().toISOString() };
        const updated = encryptSecret(key, summary, value);
        await files.write(entries.map((item) => (item === entry ? updated : item)));

        return value;
      });
    });

    return SecretVaultService.of({ list, save, delete: remove, resolveById });
  }),
);
