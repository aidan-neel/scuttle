import { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { applyScuttleMigrations } from "../../apps/server/src/persistence/migrations.ts";

export const SENTINEL_ID = "5e171e1a-0000-4000-8000-00000000cafe";
export const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13]);

const WORDS =
  "the run fix re-run server test file value thread agent error build check-in src/services/turnRunner.ts const return await image done passed read-only `bun run check` -- 2026-11-30".split(
    " ",
  );

/** About 8 KB of reply per turn; only the last one links the sentinel image. */
export const seedDataDir = (dataDir: string, turns: number): void => {
  NodeFS.mkdirSync(NodePath.join(dataDir, "attachments"), { recursive: true });
  const db = new Database(NodePath.join(dataDir, "state.sqlite"), { create: true });
  db.run("PRAGMA journal_mode = WAL; PRAGMA synchronous = OFF; PRAGMA foreign_keys = ON");
  applyScuttleMigrations(db);
  let state = 7;
  const random = (max: number) => (state = (state * 48271) % 2147483647) % max;
  const prose = (length: number) => {
    let text = "";
    while (text.length < length) text += WORDS[random(WORDS.length)] + (random(12) ? " " : ".\n");
    return text.slice(0, length);
  };
  const replies = Array.from({ length: 400 }, () => prose(7900));
  const now = new Date().toISOString();
  db.query(
    "INSERT INTO projects (id, name, path, created_at, updated_at) VALUES ('filler', 'filler', ?1, ?2, ?2)",
  ).run(dataDir, now);
  db.query(
    `INSERT INTO threads (id, project_id, project_name, title, runtime, branch, cwd, provider_id,
       provider_kind, model, status_json, created_at, updated_at)
     VALUES ('filler', 'filler', 'filler', 'filler', 'local', 'main', ?1, 'claude', 'claude', 'm',
       '{"kind":"idle"}', ?2, ?2)`,
  ).run(dataDir, now);
  const insert = db.query(
    `INSERT INTO turns (id, thread_id, seq, user_message, assistant_message, status, started_at,
       model_selection_json) VALUES (?, 'filler', ?, ?, ?, 'completed', ?, '{}')`,
  );
  // The server indexes turns for search at startup with a probe per turn that scans the index,
  // so a seeded index makes startup quadratic. An empty one is filled in a single pass.
  db.run("DROP TRIGGER trg_turns_fts_ai");
  db.transaction(() => {
    for (let i = 0; i < turns; i++) {
      const stray = random(20) ? "" : ` see ${crypto.randomUUID()} `;
      const link = i === turns - 1 ? ` ![s](/api/attachments/${SENTINEL_ID}) ` : "";
      const reply = `${stray}${i} ${replies[random(replies.length)]}${link}`;
      insert.run(crypto.randomUUID(), i, prose(150), reply, now);
    }
  })();
  NodeFS.writeFileSync(NodePath.join(dataDir, "attachments", `${SENTINEL_ID}.png`), PNG);
  db.query(
    `INSERT INTO attachments (id, kind, name, mime_type, size_bytes, ext, created_at)
     VALUES (?, 'image', 'sentinel.png', 'image/png', ?, 'png', ?)`,
  ).run(SENTINEL_ID, PNG.byteLength, now);
  db.run("PRAGMA wal_checkpoint(TRUNCATE)");
  db.close();
};
