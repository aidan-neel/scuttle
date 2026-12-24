import { Database } from "bun:sqlite";
import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { closeDatabase } from "../../src/persistence/Sqlite.ts";
import { removeDir } from "../support/removeDir.ts";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    removeDir(tempDirs.pop()!);
  }
});

const openDirtyWalDatabase = () => {
  const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-sqlite-close-"));
  tempDirs.push(dir);
  const dbPath = NodePath.join(dir, "state.sqlite");
  const db = new Database(dbPath, { create: true });
  db.run("PRAGMA journal_mode = WAL;");
  db.run("CREATE TABLE rows (body TEXT)");
  const insert = db.prepare("INSERT INTO rows (body) VALUES (?)");

  db.transaction(() => {
    for (let index = 0; index < 500; index += 1) insert.run("x".repeat(512));
  })();

  return { db, walPath: `${dbPath}-wal` };
};

const walBytes = (walPath: string) =>
  NodeFS.existsSync(walPath) ? NodeFS.statSync(walPath).size : 0;

describe("closeDatabase", () => {
  it("leaves the WAL behind on a plain close while a prepared statement is still open", () => {
    const { db, walPath } = openDirtyWalDatabase();

    db.close();

    expect(walBytes(walPath)).toBeGreaterThan(0);
  });

  it("checkpoints the WAL to zero bytes even while a prepared statement is still open", () => {
    const { db, walPath } = openDirtyWalDatabase();

    closeDatabase(db, false);

    expect(walBytes(walPath)).toBe(0);
  });
});
