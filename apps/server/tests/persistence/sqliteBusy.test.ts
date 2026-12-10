import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import * as NodePath from "node:path";
import { retryWhileBusy } from "../../src/persistence/sqliteBusy.ts";
import { useTempDirs } from "../support/tempDirs.ts";

const temp = useTempDirs();

const openPair = () => {
  const path = NodePath.join(temp.make("scuttle-busy-"), "state.sqlite");
  const db = new Database(path, { create: true });
  db.run("PRAGMA journal_mode = WAL;");
  db.run("PRAGMA busy_timeout = 0;");
  db.run("CREATE TABLE turns (id TEXT PRIMARY KEY, status TEXT)");
  db.run("INSERT INTO turns VALUES ('t1', 'running')");
  const other = new Database(path);
  return { db, other };
};

const settle = (db: Database) =>
  db.transaction(() => db.run("UPDATE turns SET status = 'completed' WHERE id = 't1'"))();

describe("retryWhileBusy", () => {
  it("commits the write once another connection releases its lock", async () => {
    const { db, other } = openPair();
    other.run("BEGIN EXCLUSIVE");
    setTimeout(() => other.run("ROLLBACK"), 60);

    await retryWhileBusy(() => settle(db), { attempts: 10, delayMs: 20 });

    expect(db.query("SELECT status FROM turns").get()).toEqual({ status: "completed" });
  });

  it("rethrows SQLITE_BUSY after the last attempt", async () => {
    const { db, other } = openPair();
    other.run("BEGIN EXCLUSIVE");

    await expect(retryWhileBusy(() => settle(db), { attempts: 2, delayMs: 1 })).rejects.toThrow(
      "database is locked",
    );
    other.run("ROLLBACK");
  });

  it("rethrows other errors without retrying", async () => {
    let calls = 0;
    const failing = () => {
      calls++;
      throw new Error("no such table: turns");
    };

    await expect(retryWhileBusy(failing, { attempts: 5, delayMs: 1 })).rejects.toThrow(
      "no such table",
    );
    expect(calls).toBe(1);
  });
});
