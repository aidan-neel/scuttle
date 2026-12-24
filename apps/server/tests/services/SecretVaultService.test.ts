import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as ServerConfig from "../../src/config.ts";
import * as Vault from "../../src/services/secrets/SecretVaultService.ts";
import { VaultFile } from "../../src/services/secrets/vaultCrypto.ts";
import { expectPrivate } from "./secretPermissions.ts";
import { removeDir } from "../support/removeDir.ts";

const secret = "fixture-only-00012345";
let root: string;
let file: string;
let key: string;

beforeEach(() => {
  root = fs.mkdtempSync(join(tmpdir(), "scuttle-vault-"));
  file = join(root, "secrets", "vault.enc.json");
  key = join(root, "secrets", "vault.key");
});

afterEach(() => removeDir(root));

const run = <A, E>(body: (vault: Vault.SecretVaultService["Service"]) => Effect.Effect<A, E>) =>
  Effect.runPromise(
    Effect.flatMap(Vault.SecretVaultService, body).pipe(
      Effect.provide(
        Vault.layer.pipe(Layer.provide(ServerConfig.layer({ dataDir: root, dbPath: ":memory:" }))),
      ),
    ),
  );

const read = () =>
  Schema.decodeUnknownSync(Schema.fromJsonString(VaultFile))(fs.readFileSync(file, "utf8"));

describe("SecretVaultService", () => {
  it("persists encrypted values with private permissions, rotates by normalized name and deletes", async () => {
    const saved = await run((vault) => vault.save({ name: "my_key", label: "Token", secret }));
    expect(saved.masked).toBe("••••2345");
    expect(fs.readFileSync(file, "utf8")).not.toContain(secret);
    expect(fs.statSync(key).size).toBe(32);
    expectPrivate(join(root, "secrets"));
    expectPrivate(file);
    expectPrivate(key);
    const first = read().entries[0]!;
    expect(first.iv).toHaveLength(24);
    expect(first.tag).toHaveLength(32);

    await run((vault) =>
      Effect.gen(function* () {
        expect(yield* vault.list()).toEqual([saved]);
        expect(yield* vault.resolveById(saved.id)).toBe(secret);
        expect((yield* vault.list())[0]?.lastUsedAt).toBeTruthy();
        const rotated = yield* vault.save({ name: "MY_KEY", secret: "4321" });
        expect(rotated).toMatchObject({
          id: saved.id,
          createdAt: saved.createdAt,
          label: "Token",
          masked: "••••",
        });
        expect(read().entries[0]?.iv).not.toBe(first.iv);
        expect(yield* vault.list()).toEqual([rotated]);
        expect(yield* vault.resolveById(saved.id)).toBe("4321");
        yield* vault.delete(saved.id);
        expect(yield* vault.list()).toEqual([]);
        expect((yield* Effect.flip(vault.resolveById(saved.id))).httpStatus).toBe(404);
      }),
    );
  });

  it("rejects modified ciphertext, metadata, and valid ciphertext copied between entries", async () => {
    await run((vault) =>
      Effect.gen(function* () {
        yield* Effect.all(
          ["A", "B"].map((name) => vault.save({ name, secret })),
          { concurrency: "unbounded" },
        );
        const original = read();
        const [a, b] = original.entries;
        if (!a || !b) throw new Error("Lost a concurrent save");
        expect(a.iv).not.toBe(b.iv);
        const bytes = Buffer.from(a.ciphertext, "base64");
        bytes[0] = bytes[0]! ^ 1;
        for (const changed of [
          { ...a, ciphertext: bytes.toString("base64") },
          { ...a, summary: { ...a.summary, name: "OTHER" } },
          { ...b, summary: a.summary },
        ]) {
          const raw = JSON.stringify({ ...original, entries: [changed, b] });
          fs.writeFileSync(file, raw);
          const error = yield* Effect.flip(vault.resolveById(a.summary.id));
          expect(error.httpStatus).toBe(500);
          expect(JSON.stringify(error)).not.toContain(secret);
          expect(fs.readFileSync(file, "utf8")).toBe(raw);
        }
      }),
    );
  });

  it("does not replace a lost key or overwrite the existing vault", async () => {
    await run((vault) =>
      Effect.gen(function* () {
        const entry = yield* vault.save({ name: "TOKEN", secret });
        const raw = fs.readFileSync(file, "utf8");
        fs.unlinkSync(key);
        yield* Effect.flip(vault.resolveById(entry.id));
        yield* Effect.flip(vault.save({ name: "OTHER", secret }));
        expect(fs.existsSync(key)).toBe(false);
        expect(fs.readFileSync(file, "utf8")).toBe(raw);
      }),
    );
  });
});
