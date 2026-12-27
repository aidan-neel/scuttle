import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as Effect from "effect/Effect";
import * as ManagedRuntime from "effect/ManagedRuntime";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import * as Sqlite from "../../src/persistence/Sqlite.ts";
import { makeAppLayer } from "../../src/server.ts";
import { STALE_UPLOAD_AGE_MS, sweepStaleAttachments } from "../../src/services/attachmentSweep.ts";
import { removeDir } from "../support/removeDir.ts";

const NOW = new Date("2026-12-04T12:00:00.000Z");
const HOUR_MS = 60 * 60 * 1000;

describe("sweeping stale uploads", () => {
  let root = "";
  let db: Database;

  beforeEach(() => {
    root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-sweep-"));
    NodeFS.mkdirSync(NodePath.join(root, "attachments"));
    db = new Database(NodePath.join(root, "state.sqlite"), { create: true });
    applyScuttleMigrations(db);
    db.run("PRAGMA foreign_keys = OFF");
  });

  afterEach(() => {
    db.close();
    removeDir(root);
  });

  const imagePath = (id: string) => NodePath.join(root, "attachments", `${id}.png`);
  const stored = (id: string) =>
    NodeFS.existsSync(imagePath(id)) &&
    db.query("SELECT 1 FROM attachments WHERE id = ?").get(id) !== null;

  const addImage = (into: Database, ageMs: number, now = NOW): string => {
    const id = crypto.randomUUID();
    NodeFS.writeFileSync(imagePath(id), "png");
    into
      .query(
        "INSERT INTO attachments (id, kind, name, mime_type, size_bytes, ext, created_at) VALUES (?, 'image', 'a.png', 'image/png', 3, 'png', ?)",
      )
      .run(id, new Date(now.getTime() - ageMs).toISOString());
    return id;
  };

  const reference = (into: Database, id: string) =>
    into
      .query("INSERT INTO design_tokens (file_id, name, value) VALUES ('file', ?, ?)")
      .run(id, `url(/api/attachments/${id})`);

  it("deletes the row and file of an unreferenced upload older than a day", async () => {
    const stale = addImage(db, STALE_UPLOAD_AGE_MS + HOUR_MS);

    const swept = await sweepStaleAttachments(db, NOW);

    expect([...swept]).toEqual([stale]);
    expect(stored(stale)).toBe(false);
    expect(NodeFS.existsSync(imagePath(stale))).toBe(false);
  });

  it("keeps an unreferenced upload younger than a day, such as a fresh draft's image", async () => {
    const fresh = addImage(db, STALE_UPLOAD_AGE_MS - HOUR_MS);

    const swept = await sweepStaleAttachments(db, NOW);

    expect(swept.size).toBe(0);
    expect(stored(fresh)).toBe(true);
  });

  it("keeps an old upload that something still references", async () => {
    const sent = addImage(db, 30 * STALE_UPLOAD_AGE_MS);
    reference(db, sent);

    const swept = await sweepStaleAttachments(db, NOW);

    expect(swept.size).toBe(0);
    expect(stored(sent)).toBe(true);
  });

  it("runs when the server boots", async () => {
    const bootedAt = new Date();
    const stale = addImage(db, STALE_UPLOAD_AGE_MS + HOUR_MS, bootedAt);
    const fresh = addImage(db, HOUR_MS, bootedAt);
    const sent = addImage(db, 30 * STALE_UPLOAD_AGE_MS, bootedAt);
    reference(db, sent);
    const dbPath = NodePath.join(root, "state.sqlite");
    const runtime = ManagedRuntime.make(makeAppLayer({ dbPath, dataDir: root }));

    try {
      await runtime.runPromise(
        Effect.gen(function* () {
          yield* Sqlite.SqliteDatabase;
        }),
      );
      const deadline = Date.now() + 5_000;
      while (stored(stale) && Date.now() < deadline) await Bun.sleep(20);

      expect(stored(stale)).toBe(false);
      expect(stored(fresh)).toBe(true);
      expect(stored(sent)).toBe(true);
    } finally {
      await runtime.dispose();
    }
  });
});
