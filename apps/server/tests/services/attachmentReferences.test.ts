import { Database } from "bun:sqlite";
import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { applyScuttleMigrations } from "../../src/persistence/migrations.ts";
import { withUnreferencedAttachments } from "../../src/services/attachmentReferences.ts";
import { deleteUnreferencedAttachments } from "../../src/services/AttachmentService.ts";
import { removeDir } from "../support/removeDir.ts";

const SCANNED = [
  ["turns", "attachments_json"],
  ["turns", "assistant_attachments_json"],
  ["turns", "user_message"],
  ["turns", "assistant_message"],
  ["turns", "final_report"],
  ["queued_turns", "attachments_json"],
  ["queued_turns", "prompt"],
  ["agent_issues", "attachments_json"],
  ["agent_issues", "description"],
  ["agent_issue_activities", "body"],
  ["agent_delegations", "brief"],
  ["agent_delegations", "result_summary"],
  ["agent_delegation_questions", "question"],
  ["agent_delegation_questions", "context"],
  ["agent_delegation_questions", "answer"],
  ["design_artboards", "html"],
  ["design_artboards", "css"],
  ["design_artboards", "background"],
  ["design_tokens", "value"],
  ["design_comments", "body"],
  ["agent_memories", "content"],
  ["agents", "instructions_md"],
  ["scheduled_tasks", "prompt"],
] as const;

describe("deleting unreferenced attachments", () => {
  let root = "";
  let db: Database;
  let rows = 0;

  beforeEach(() => {
    root = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-refs-"));
    NodeFS.mkdirSync(NodePath.join(root, "attachments"));
    db = new Database(NodePath.join(root, "state.sqlite"), { create: true });
    db.run("PRAGMA journal_mode = WAL; PRAGMA synchronous = OFF");
    applyScuttleMigrations(db);
    db.run("PRAGMA foreign_keys = OFF");
  });

  afterEach(() => {
    db.close();
    removeDir(root);
  });

  const imagePath = (id: string) => NodePath.join(root, "attachments", `${id}.png`);
  const exists = (id: string) => NodeFS.existsSync(imagePath(id));

  const addImage = (): string => {
    const id = crypto.randomUUID();
    NodeFS.writeFileSync(imagePath(id), "png");
    db.query(
      "INSERT INTO attachments (id, kind, name, mime_type, size_bytes, ext, created_at) VALUES (?, 'image', 'a.png', 'image/png', 3, 'png', '')",
    ).run(id);
    return id;
  };

  const insertText = (table: string, column: string, text: string, into: Database = db) => {
    const required = into
      .query<{ readonly name: string; readonly type: string }, []>(
        `SELECT name, type FROM pragma_table_info('${table}')
         WHERE (pk > 0 OR ("notnull" = 1 AND dflt_value IS NULL)) AND name != '${column}'`,
      )
      .all();
    const names = [...required.map((entry) => entry.name), column];
    const values = [
      ...required.map((entry) => (entry.type === "TEXT" ? `row-${++rows}` : ++rows)),
      text,
    ];
    into
      .query(`INSERT INTO ${table} (${names.join(", ")}) VALUES (${names.map(() => "?").join()})`)
      .run(...values);
  };

  const link = (id: string) => `![shot](/api/attachments/${id})`;
  const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

  it.each(SCANNED)("keeps an image linked after a NUL byte in %s.%s", async (table, column) => {
    const [kept, unused] = [addImage(), addImage()];
    insertText(table, column, `log:\0 end\n${link(kept.toUpperCase())}`);
    await deleteUnreferencedAttachments(db, [kept, unused]);
    expect([exists(kept), exists(unused)]).toEqual([true, false]);
  });

  it("keeps images stored beside a JSON-escaped NUL", async () => {
    const [kept, unused] = [addImage(), addImage()];
    const stored = JSON.stringify([{ name: "a\0b.png", id: kept.toUpperCase() }]);
    expect(stored).toContain("\\u0000");
    insertText("turns", "attachments_json", stored);
    await deleteUnreferencedAttachments(db, [kept, unused]);
    expect([exists(kept), exists(unused)]).toEqual([true, false]);
  });

  it("finds an id that follows text shaped like part of an id", async () => {
    const kept = addImage();
    insertText("turns", "assistant_message", `-dead-beef-cafe-0000-1111-${kept}-2222-3333-4444-`);
    await deleteUnreferencedAttachments(db, [kept]);
    expect(exists(kept)).toBe(true);
  });

  it("lets other work run while it checks references", async () => {
    const unused = addImage();
    for (let i = 0; i < 500; i++) insertText("turns", "assistant_message", `reply ${i}`);
    let settled = false;
    const deletion = Promise.resolve(deleteUnreferencedAttachments(db, [unused])).then(() => {
      settled = true;
    });
    let turnsWhileChecking = 0;
    while (!settled) {
      await tick();
      turnsWhileChecking++;
    }
    await deletion;
    expect(turnsWhileChecking).toBeGreaterThan(3);
    expect(exists(unused)).toBe(false);
  });

  const writeDuringCheck = async (ids: ReadonlyArray<string>, write: () => void) => {
    let settled = false;
    const deletion = Promise.resolve(deleteUnreferencedAttachments(db, ids)).then(() => {
      settled = true;
    });
    for (let i = 0; i < 4; i++) await tick();
    expect(settled).toBe(false);
    write();
    await deletion;
  };

  it("keeps an image that a new row links while the check is running", async () => {
    const [kept, unused] = [addImage(), addImage()];
    await writeDuringCheck([kept, unused], () => insertText("turns", "user_message", link(kept)));
    expect([exists(kept), exists(unused)]).toEqual([true, false]);
  });

  it("keeps an image that an edited row links while the check is running", async () => {
    const [kept, unused] = [addImage(), addImage()];
    insertText("turns", "assistant_message", "streaming");
    await writeDuringCheck([kept, unused], () =>
      db.query("UPDATE turns SET assistant_message = ?").run(`streaming\0 ${link(kept)}`),
    );
    expect([exists(kept), exists(unused)]).toEqual([true, false]);
  });

  it("keeps every image when another connection writes while the check is running", async () => {
    const unused = addImage();
    const other = new Database(NodePath.join(root, "state.sqlite"));
    try {
      await writeDuringCheck([unused], () => insertText("agent_memories", "content", "x", other));
      expect(exists(unused)).toBe(true);
    } finally {
      other.close();
    }
  });

  it("settles every request that arrives while another check is running", async () => {
    const images = Array.from({ length: 20 }, addImage);
    insertText("design_comments", "body", link(images[7]!));
    await Promise.all(images.map((id) => deleteUnreferencedAttachments(db, [id])));
    expect(images.filter(exists)).toEqual([images[7]!]);
  });

  it("finds a link in a row past the first page of rows", async () => {
    const [kept, unused] = [addImage(), addImage()];
    for (let i = 0; i < 150; i++) insertText("turns", "assistant_message", `reply ${i}`);
    insertText("turns", "assistant_message", link(kept));
    for (let i = 0; i < 20; i++) insertText("turns", "assistant_message", `later ${i}`);
    await deleteUnreferencedAttachments(db, [kept, unused]);
    expect([exists(kept), exists(unused)]).toEqual([true, false]);
  });

  it("reports nothing unreferenced for ids that are not stored image ids", async () => {
    const found = await withUnreferencedAttachments(db, ["abc", "", " ", "../x"], (ids) => [
      ...ids,
    ]);
    expect(found).toEqual([]);
  });

  it("blocks writes from other connections while it deletes", async () => {
    const unused = addImage();
    const other = new Database(NodePath.join(root, "state.sqlite"));
    try {
      const blocked = await withUnreferencedAttachments(db, [unused], () => {
        try {
          insertText("agent_memories", "content", link(unused), other);
          return "written";
        } catch (cause) {
          return cause instanceof Error ? cause.message : String(cause);
        }
      });
      expect(blocked).toContain("locked");
    } finally {
      other.close();
    }
  });

  it("fails when the writes made with the answer can't be committed", async () => {
    const unused = addImage();
    db.run("PRAGMA foreign_keys = ON");
    db.run("CREATE TABLE parent (id INTEGER PRIMARY KEY)");
    db.run("CREATE TABLE child (parent INTEGER REFERENCES parent DEFERRABLE INITIALLY DEFERRED)");
    const saved = withUnreferencedAttachments(db, [unused], () => {
      db.run("INSERT INTO child VALUES (1)");
      return "saved";
    });
    await expect(saved).rejects.toThrow("FOREIGN KEY");
  });

  it("rolls back the writes made with the answer when using it fails", async () => {
    const unused = addImage();
    const saved = withUnreferencedAttachments(db, [unused], () => {
      insertText("agent_memories", "content", "half written");
      throw new Error("use failed");
    });
    await expect(saved).rejects.toThrow("use failed");
    expect(db.query("SELECT count(*) AS n FROM agent_memories").get()).toEqual({ n: 0 });
  });

  it("keeps the image file when its delete can't be committed", async () => {
    const unused = addImage();
    db.run("PRAGMA foreign_keys = ON");
    db.run(
      "CREATE TABLE pin (attachment TEXT REFERENCES attachments (id) DEFERRABLE INITIALLY DEFERRED)",
    );
    db.query("INSERT INTO pin VALUES (?)").run(unused);
    await expect(deleteUnreferencedAttachments(db, [unused])).rejects.toThrow("FOREIGN KEY");
    expect(exists(unused)).toBe(true);
  });

  it("still checks after another check left write hooks behind", async () => {
    const [kept, unused] = [addImage(), addImage()];
    db.run("CREATE TEMP TABLE attachment_scan_writes (source INTEGER, written INTEGER)");
    db.run(
      `CREATE TEMP TRIGGER attachment_scan_writes_turns_0
       AFTER INSERT ON main.turns BEGIN SELECT 1; END`,
    );
    insertText("turns", "user_message", link(kept));
    await deleteUnreferencedAttachments(db, [kept, unused]);
    expect([exists(kept), exists(unused)]).toEqual([true, false]);
  });

  it("leaves no write hooks behind after a check", async () => {
    await deleteUnreferencedAttachments(db, [addImage()]);
    const triggers = db
      .query<{ readonly name: string }, []>(
        "SELECT name FROM sqlite_temp_master WHERE type = 'trigger'",
      )
      .all();
    expect(triggers).toEqual([]);
  });
});
