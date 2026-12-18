import { Database } from "bun:sqlite";
import { describe, expect, it } from "bun:test";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { searchThreadsInDb } from "../../src/services/threadSearch.ts";

const NOW = "2026-12-09T10:00:00.000Z";

const makeDb = () => {
  const db = new Database(":memory:");
  applyScuttleMigrations(db);
  db.run(
    `INSERT INTO projects (id, name, path, created_at, updated_at) VALUES ('p', 'P', '/tmp/p', '${NOW}', '${NOW}')`,
  );
  db.run(
    `INSERT INTO threads (id, project_id, project_name, title, runtime, branch, cwd, provider_id, provider_kind, model, status_json, created_at, updated_at)
     VALUES ('th', 'p', 'P', 'Thread', 'local', 'main', '/tmp/p', 'claude', 'claude', 'm', '{"kind":"idle"}', '${NOW}', '${NOW}')`,
  );
  return db;
};

const insertTurn = (db: Database, id: string, userMessage: string, status = "completed") =>
  db
    .query(
      `INSERT INTO turns (id, thread_id, seq, user_message, assistant_message, status, started_at, model_selection_json)
       VALUES (?, 'th', (SELECT COUNT(*) FROM turns), ?, '', ?, ?, '{}')`,
    )
    .run(id, userMessage, status, NOW);

const ftsHits = (db: Database, match: string) =>
  db
    .query<{ readonly turn_id: string }, [string]>(
      "SELECT turn_id FROM turns_fts WHERE turns_fts MATCH ?",
    )
    .all(match)
    .map((row) => row.turn_id);

const triggerSql = (db: Database, table: string) =>
  db
    .query<{ readonly sql: string }, [string]>(
      "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND tbl_name = ? AND sql LIKE '%_fts%'",
    )
    .all(table)
    .map((row) => row.sql);

const alignedTurnRows = (db: Database) =>
  db
    .query<{ readonly n: number }, []>(
      "SELECT COUNT(*) AS n FROM turns t JOIN turns_fts f ON f.rowid = t.rowid AND f.turn_id = t.id",
    )
    .get()?.n;

describe("full-text index rowids", () => {
  it("deletes turn and memory index rows by rowid lookup, never by scanning an unindexed id", () => {
    const db = makeDb();
    for (const [table, fts] of [
      ["turns", "turns_fts"],
      ["agent_memories", "agent_memories_fts"],
    ] as const) {
      const triggers = triggerSql(db, table);
      expect(triggers).toHaveLength(3);
      for (const sql of triggers.filter((text) => text.includes("DELETE FROM"))) {
        expect(sql).toContain(`DELETE FROM ${fts} WHERE rowid = old.rowid`);
      }

      const [byRowid] = db
        .query<{ readonly detail: string }, [number]>(
          `EXPLAIN QUERY PLAN DELETE FROM ${fts} WHERE rowid = ?`,
        )
        .all(1);
      expect(byRowid?.detail).toMatch(/VIRTUAL TABLE INDEX \d+:=$/);
    }
  });

  it("indexes a turn's prompt at once and its reply when it settles, and drops it on delete", () => {
    const db = makeDb();
    insertTurn(db, "turn-1", "Investigate the quartz pipeline", "running");
    expect(ftsHits(db, "quartz")).toEqual(["turn-1"]);

    db.query("UPDATE turns SET assistant_message = ? WHERE id = ?").run(
      "Streaming obsidian",
      "turn-1",
    );
    expect(ftsHits(db, "obsidian")).toEqual([]);
    expect(searchThreadsInDb(db, "obsidian").matches[0]).toMatchObject({ turnId: "turn-1" });

    db.query("UPDATE turns SET assistant_message = ?, status = 'completed' WHERE id = ?").run(
      "Settled obsidian cache",
      "turn-1",
    );
    expect(ftsHits(db, "obsidian")).toEqual(["turn-1"]);

    db.query("UPDATE turns SET assistant_message = ? WHERE id = ?").run("Rewrote basalt", "turn-1");
    expect(ftsHits(db, "obsidian")).toEqual([]);
    expect(ftsHits(db, "basalt")).toEqual(["turn-1"]);
    expect(searchThreadsInDb(db, "basalt").matches[0]).toMatchObject({ role: "assistant" });

    db.query("DELETE FROM turns WHERE id = ?").run("turn-1");
    expect(ftsHits(db, "quartz OR basalt")).toEqual([]);
  });

  it("rebuilds a legacy index whose rowids do not match the turns once", () => {
    const db = makeDb();
    for (const name of ["trg_turns_fts_ai", "trg_turns_fts_au", "trg_turns_fts_ad"]) {
      db.run(`DROP TRIGGER ${name}`);
    }
    db.run("DROP TABLE turns_fts");
    db.run(
      "CREATE VIRTUAL TABLE turns_fts USING fts5(turn_id UNINDEXED, thread_id UNINDEXED, user_message, assistant_message)",
    );
    db.run(`CREATE TRIGGER trg_turns_fts_au AFTER UPDATE OF user_message, assistant_message ON turns
      BEGIN
        DELETE FROM turns_fts WHERE turn_id = old.id;
        INSERT INTO turns_fts(turn_id, thread_id, user_message, assistant_message)
        VALUES (new.id, new.thread_id, new.user_message, new.assistant_message);
      END`);
    insertTurn(db, "turn-a", "first amber");
    insertTurn(db, "turn-b", "second beryl");
    db.run(
      `INSERT INTO turns_fts(turn_id, thread_id, user_message, assistant_message)
       SELECT id, thread_id, user_message, assistant_message FROM turns ORDER BY rowid DESC`,
    );
    expect(alignedTurnRows(db)).toBe(0);

    applyScuttleMigrations(db);
    expect(alignedTurnRows(db)).toBe(2);
    expect(ftsHits(db, "amber")).toEqual(["turn-a"]);
    applyScuttleMigrations(db);
    expect(alignedTurnRows(db)).toBe(2);
  });

  it("boots a synced database without a per-turn backfill scan and repairs a missing row after marker invalidation", () => {
    const db = makeDb();
    const insert = db.query(
      `INSERT INTO turns (id, thread_id, seq, user_message, assistant_message, status, started_at, model_selection_json)
       VALUES (?, 'th', ?, ?, ?, 'completed', ?, '{}')`,
    );
    db.transaction(() => {
      for (let n = 0; n < 3_000; n += 1) {
        insert.run(`turn-${n}`, n, `prompt ${n}`, "reply ".repeat(50), NOW);
      }
    })();

    const startedAt = performance.now();
    applyScuttleMigrations(db);
    expect(performance.now() - startedAt).toBeLessThan(250);

    db.run("DELETE FROM turns_fts WHERE rowid = (SELECT rowid FROM turns WHERE id = 'turn-7')");
    db.run("DELETE FROM scuttle_meta WHERE key='schema_cookie'");
    applyScuttleMigrations(db);
    expect(alignedTurnRows(db)).toBe(3_000);
  });

  it("keeps memory search rows in step with active memories", () => {
    const db = makeDb();
    const memoryIds = () =>
      db
        .query<{ readonly id: string }, []>(
          "SELECT f.id FROM agent_memories_fts f JOIN agent_memories m ON m.rowid = f.rowid",
        )
        .all()
        .map((row) => row.id);
    db.run(
      `INSERT INTO agent_memories (id, agent_id, category, title, content, created_at, updated_at)
       VALUES ('m1', 'a', 'fact', 'Deploys', 'blue-green', '${NOW}', '${NOW}'),
              ('m2', 'a', 'fact', 'Tests', 'bun test', '${NOW}', '${NOW}')`,
    );
    expect(memoryIds()).toEqual(["m1", "m2"]);

    db.run(`UPDATE agent_memories SET superseded_at = '${NOW}' WHERE id = 'm1'`);
    db.run("UPDATE agent_memories SET hit_count = hit_count + 1 WHERE id = 'm2'");
    expect(memoryIds()).toEqual(["m2"]);

    db.run("DELETE FROM agent_memories WHERE id = 'm2'");
    expect(memoryIds()).toEqual([]);
    expect(db.query("SELECT COUNT(*) AS n FROM agent_memories_fts").get()).toEqual({ n: 0 });
  });
});
