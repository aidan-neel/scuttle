import { Database } from "bun:sqlite";
import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { applyScuttleMigrations } from "../../../src/persistence/migrations.ts";
import {
  FORGE_ACCOUNTS_FILE,
  makeForgeAccountStore,
  type StoredForgeAccount,
} from "../../../src/services/gitForge/forgeAccounts.ts";
import { removeDir } from "../../support/removeDir.ts";

const TOKEN = "gho_abcdefghijklmnopqrstuvwxyz0123456789";

const account: StoredForgeAccount = {
  forge: "github",
  host: "github.com",
  authSource: "oauth",
  token: TOKEN,
  username: "octo",
  displayName: "Octo Cat",
  avatarUrl: "https://avatars.githubusercontent.com/u/1",
  scopes: ["repo", "read:org"],
};

const dirs: string[] = [];

const setup = () => {
  const dataDir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-forge-accounts-"));
  dirs.push(dataDir);
  const db = new Database(":memory:");
  applyScuttleMigrations(db);
  return { db, dataDir, file: NodePath.join(dataDir, FORGE_ACCOUNTS_FILE) };
};

afterEach(() => {
  for (const dir of dirs.splice(0)) removeDir(dir);
});

describe("forge account store", () => {
  it("writes credentials to an owner-only file and reads them back", () => {
    const { db, dataDir, file } = setup();
    const store = makeForgeAccountStore({ db, dataDir });

    store.save(account);

    expect(NodeFS.statSync(file).mode & 0o777).toBe(0o600);
    expect(store.get("github")).toEqual(account);
    expect(NodeFS.readdirSync(dataDir)).toEqual([FORGE_ACCOUNTS_FILE]);
  });

  it("keeps the file owner-only after replacing a credential", () => {
    const { db, dataDir, file } = setup();
    const store = makeForgeAccountStore({ db, dataDir });
    store.save(account);

    store.save({ ...account, authSource: "token", token: "ghp_replacementreplacement00" });

    expect(NodeFS.statSync(file).mode & 0o777).toBe(0o600);
    expect(store.list()).toHaveLength(1);
    expect(store.get("github")?.authSource).toBe("token");
  });

  it("signs out one forge without touching the others", () => {
    const { db, dataDir } = setup();
    const store = makeForgeAccountStore({ db, dataDir });
    store.save(account);
    store.save({
      ...account,
      forge: "gitlab",
      host: "gitlab.com",
      token: "glpat-xxxxxxxxxxxxxxxxxxxx",
    });

    store.remove("github");

    expect(store.get("github")).toBeNull();
    expect(store.get("gitlab")?.host).toBe("gitlab.com");
    expect(NodeFS.readFileSync(NodePath.join(dataDir, FORGE_ACCOUNTS_FILE), "utf8")).not.toContain(
      TOKEN,
    );
  });

  it("moves credentials out of SQLite into the owner-only file once", () => {
    const { db, dataDir, file } = setup();
    db.query(
      `INSERT INTO git_forge_accounts (forge, host, auth_source, token, username, created_at, updated_at)
       VALUES ('github', 'github.com', 'token', ?, 'octo', 'now', 'now')`,
    ).run(TOKEN);

    const store = makeForgeAccountStore({ db, dataDir });

    expect(store.get("github")).toMatchObject({ token: TOKEN, username: "octo", scopes: [] });
    expect(NodeFS.statSync(file).mode & 0o777).toBe(0o600);
    expect(db.query("SELECT COUNT(*) AS n FROM git_forge_accounts").get()).toEqual({ n: 0 });
  });

  it("treats an unreadable or corrupt file as signed out", () => {
    const { db, dataDir, file } = setup();
    NodeFS.writeFileSync(file, "{not json", { mode: 0o600 });

    expect(makeForgeAccountStore({ db, dataDir }).get("github")).toBeNull();
  });
});
