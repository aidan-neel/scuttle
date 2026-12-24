import { Database } from "bun:sqlite";
import { afterEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ServerConfig from "../../src/config.ts";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { removeDir } from "../support/removeDir.ts";

const indexNames = (db: Database): ReadonlyArray<string> =>
  db
    .query<{ readonly name: string }, []>(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'turns'",
    )
    .all()
    .map((row) => row.name);

const queryPlan = (db: Database, sql: string): string =>
  db
    .query<{ readonly detail: string }, []>(`EXPLAIN QUERY PLAN ${sql}`)
    .all()
    .map((row) => row.detail)
    .join(" | ");

describe("SQLite tuning", () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      removeDir(tempDirs.pop()!);
    }
  });

  it("adds the thread cost covering index to fresh and already-current databases", () => {
    const db = new Database(":memory:");
    try {
      db.run("PRAGMA foreign_keys = ON;");
      applyScuttleMigrations(db);
      expect(indexNames(db)).toContain("idx_turns_thread_cost");

      db.run("DROP INDEX idx_turns_thread_cost;");
      expect(indexNames(db)).not.toContain("idx_turns_thread_cost");

      applyScuttleMigrations(db);
      expect(indexNames(db)).toContain("idx_turns_thread_cost");
    } finally {
      db.close();
    }
  });

  it("aggregates thread cost from the index without scanning turn rows", () => {
    const db = new Database(":memory:");
    try {
      applyScuttleMigrations(db);
      const plan = queryPlan(
        db,
        "SELECT thread_id, SUM(cost_usd) AS cost_usd FROM turns GROUP BY thread_id",
      );
      expect(plan).toContain("COVERING INDEX idx_turns_thread_cost");
      expect(plan).not.toMatch(/SCAN turns(?! USING)/);
    } finally {
      db.close();
    }
  });

  it("caps the page cache at 4 MB and maps 32 MB of the database file", async () => {
    const dir = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-sqlite-tuning-"));
    tempDirs.push(dir);
    const dbPath = NodePath.join(dir, "state.sqlite");
    const layer = Sqlite.layer.pipe(
      Layer.provide(
        ServerConfig.layer({
          dbPath,
          port: 0,
          version: "test",
        }),
      ),
    );

    const values = await Effect.runPromise(
      Effect.gen(function* () {
        const { db } = yield* Sqlite.SqliteDatabase;
        const walPath = `${dbPath}-wal`;
        return {
          cacheSize: db.query<{ readonly cache_size: number }, []>("PRAGMA cache_size").get()
            ?.cache_size,
          mmapSize: db.query<{ readonly mmap_size: number }, []>("PRAGMA mmap_size").get()
            ?.mmap_size,
          journalMode: db.query<{ readonly journal_mode: string }, []>("PRAGMA journal_mode").get()
            ?.journal_mode,
          walAutocheckpoint: db
            .query<{ readonly wal_autocheckpoint: number }, []>("PRAGMA wal_autocheckpoint")
            .get()?.wal_autocheckpoint,
          journalSizeLimit: db
            .query<{ readonly journal_size_limit: number }, []>("PRAGMA journal_size_limit")
            .get()?.journal_size_limit,
          walBytesAfterMigration: NodeFS.existsSync(walPath) ? NodeFS.statSync(walPath).size : 0,
        };
      }).pipe(Effect.provide(layer)),
    );

    expect(values.cacheSize).toBe(-4000);
    expect(values.mmapSize).toBe(33_554_432);
    expect(values.journalMode).toBe("wal");
    expect(values.walAutocheckpoint).toBe(256);
    expect(values.journalSizeLimit).toBe(2_097_152);
    expect(values.walBytesAfterMigration).toBe(0);
  });
});
