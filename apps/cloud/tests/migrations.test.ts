import { describe, expect, test } from "bun:test";
import { Database } from "bun:sqlite";
import { CLOUD_MIGRATIONS, applyCloudMigrations } from "../src/db/migrations.ts";

const openV1 = (): Database => {
  const db = new Database(":memory:", { strict: true });
  db.run("PRAGMA foreign_keys = ON");
  db.run(CLOUD_MIGRATIONS[0] ?? "");
  db.run("PRAGMA user_version = 1");
  db.run("INSERT INTO users VALUES ('usr_1', 42, 'alice', 'Alice', NULL, 1000)");
  db.run("INSERT INTO sessions VALUES ('hash-1', 'usr_1', 1000, 1000)");
  db.run(
    `INSERT INTO environments VALUES ('env_1', 'usr_1', 'box', 'box.local', 'linux', 'x64',
       '0.2.0', 'up', 'mach-hash', NULL, 1000)`,
  );
  db.run("INSERT INTO settings VALUES ('usr_1', 3, '{}', 1000)");

  return db;
};

const count = (db: Database, table: string): number =>
  db.query<{ n: number }, []>(`SELECT COUNT(*) AS n FROM ${table}`).get()?.n ?? 0;

describe("cloud migrations", () => {
  test("upgrades a v1 database to v2 and keeps every user-owned row", () => {
    const db = openV1();

    applyCloudMigrations(db);

    const version = db.query<{ user_version: number }, []>("PRAGMA user_version").get();
    const user = db.query<Record<string, unknown>, []>("SELECT * FROM users").get();
    expect(version?.user_version).toBe(CLOUD_MIGRATIONS.length);
    expect(user).toMatchObject({ id: "usr_1", github_id: 42, login: "alice", email: null });
    expect(count(db, "sessions")).toBe(1);
    expect(count(db, "environments")).toBe(1);
    expect(count(db, "settings")).toBe(1);
    expect(db.query("PRAGMA foreign_key_check").all()).toEqual([]);
  });

  test("turns foreign keys back on and still cascades user deletes after the rebuild", () => {
    const db = openV1();
    applyCloudMigrations(db);

    const pragma = db.query<{ foreign_keys: number }, []>("PRAGMA foreign_keys").get();
    db.run("DELETE FROM users WHERE id = 'usr_1'");

    expect(pragma?.foreign_keys).toBe(1);
    expect(count(db, "sessions")).toBe(0);
    expect(count(db, "environments")).toBe(0);
    expect(count(db, "settings")).toBe(0);
  });

  test("aborts the upgrade and stays on v1 when a row is orphaned", () => {
    const db = openV1();
    db.run("PRAGMA foreign_keys = OFF");
    db.run("INSERT INTO sessions VALUES ('orphan', 'usr_missing', 1000, 1000)");
    db.run("PRAGMA foreign_keys = ON");

    expect(() => applyCloudMigrations(db)).toThrow("foreign key violations");

    const version = db.query<{ user_version: number }, []>("PRAGMA user_version").get();
    expect(version?.user_version).toBe(1);
    expect(count(db, "users")).toBe(1);
  });

  test("builds a fresh database that accepts email users and rejects rows with no identity", () => {
    const db = new Database(":memory:", { strict: true });

    applyCloudMigrations(db);
    db.run(
      "INSERT INTO users (id, email, password_hash, login, created_at) VALUES ('usr_e', 'a@x.com', 'h', 'a', 1)",
    );

    expect(() =>
      db.run("INSERT INTO users (id, login, created_at) VALUES ('usr_bad', 'bad', 1)"),
    ).toThrow();
    expect(() =>
      db.run(
        "INSERT INTO users (id, email, password_hash, login, created_at) VALUES ('usr_d', 'a@x.com', 'h', 'a', 1)",
      ),
    ).toThrow();
    expect(count(db, "metadata")).toBe(0);
    expect(count(db, "telemetry_accounts")).toBe(0);
  });
});
