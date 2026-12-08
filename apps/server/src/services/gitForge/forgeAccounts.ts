import type { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { ForgeKind } from "@scuttle/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { ServerConfig } from "../../config.ts";
import * as Sqlite from "../../persistence/Sqlite.ts";

export const FORGE_ACCOUNTS_FILE = "git-forge-accounts.json";

const StoredForgeAccount = Schema.Struct({
  forge: ForgeKind,
  host: Schema.String,
  authSource: Schema.Literals(["oauth", "token"]),
  token: Schema.String,
  username: Schema.NullOr(Schema.String),
  displayName: Schema.NullOr(Schema.String),
  avatarUrl: Schema.NullOr(Schema.String),
  scopes: Schema.Array(Schema.String),
});
export type StoredForgeAccount = typeof StoredForgeAccount.Type;

const decodeAccounts = Schema.decodeUnknownOption(
  Schema.fromJsonString(Schema.Array(StoredForgeAccount)),
);

interface LegacyRow {
  readonly forge: string;
  readonly host: string;
  readonly auth_source: string;
  readonly token: string;
  readonly username: string | null;
}

const fromLegacyRow = (row: LegacyRow): StoredForgeAccount | null => {
  const forge = row.forge === "github" || row.forge === "gitlab" ? row.forge : null;
  const authSource =
    row.auth_source === "oauth" || row.auth_source === "token" ? row.auth_source : null;
  if (forge === null || authSource === null) return null;
  return {
    forge,
    host: row.host,
    authSource,
    token: row.token,
    username: row.username,
    displayName: null,
    avatarUrl: null,
    scopes: [],
  };
};

const readAccounts = (file: string): ReadonlyArray<StoredForgeAccount> => {
  let text: string;
  try {
    text = NodeFS.readFileSync(file, "utf8");
  } catch {
    return [];
  }
  const decoded = decodeAccounts(text);
  return decoded._tag === "Some" ? decoded.value : [];
};

const writeAccounts = (file: string, accounts: ReadonlyArray<StoredForgeAccount>) => {
  NodeFS.mkdirSync(NodePath.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}.${crypto.randomUUID()}.tmp`;
  try {
    const fd = NodeFS.openSync(temp, "wx", 0o600);
    try {
      NodeFS.writeSync(fd, JSON.stringify(accounts, null, 2));
    } finally {
      NodeFS.closeSync(fd);
    }
    NodeFS.renameSync(temp, file);
  } catch (error) {
    NodeFS.rmSync(temp, { force: true });
    throw error;
  }
};

const migrateLegacyRows = (db: Database, file: string) => {
  const rows = db
    .query<LegacyRow, []>(
      "SELECT forge, host, auth_source, token, username FROM git_forge_accounts",
    )
    .all();
  if (rows.length === 0) return;
  const current = readAccounts(file);
  const migrated = rows
    .map(fromLegacyRow)
    .filter((account) => account !== null)
    .filter((account) => !current.some((existing) => existing.forge === account.forge));
  writeAccounts(file, [...current, ...migrated]);
  db.query("DELETE FROM git_forge_accounts").run();
};

export const makeForgeAccountStore = (input: {
  readonly db: Database;
  readonly dataDir: string;
}) => {
  const file = NodePath.join(input.dataDir, FORGE_ACCOUNTS_FILE);
  migrateLegacyRows(input.db, file);

  return {
    get: (forge: ForgeKind): StoredForgeAccount | null =>
      readAccounts(file).find((account) => account.forge === forge) ?? null,
    list: (): ReadonlyArray<StoredForgeAccount> => readAccounts(file),
    save: (account: StoredForgeAccount): void => {
      const others = readAccounts(file).filter((existing) => existing.forge !== account.forge);
      writeAccounts(file, [...others, account]);
    },
    remove: (forge: ForgeKind): void => {
      const remaining = readAccounts(file).filter((account) => account.forge !== forge);
      writeAccounts(file, remaining);
    },
  };
};

export type ForgeAccountStore = ReturnType<typeof makeForgeAccountStore>;

export class ForgeAccounts extends Context.Service<ForgeAccounts, ForgeAccountStore>()(
  "scuttle/server/ForgeAccounts",
) {}

export const forgeAccountsLayer = Layer.effect(
  ForgeAccounts,
  Effect.gen(function* () {
    const { db } = yield* Sqlite.SqliteDatabase;
    const config = yield* ServerConfig;
    return makeForgeAccountStore({ db, dataDir: config.dataDir });
  }),
);
