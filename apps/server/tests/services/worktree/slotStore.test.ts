import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { applyScuttleMigrations } from "../../../src/persistence/migrations.ts";
import {
  allocateSlot,
  conductorEnv,
  findSlotForCwd,
  listSlots,
  MAX_SLOTS,
  PORTS_PER_SLOT,
  readSlot,
  reconcileSlots,
  releaseSlot,
  slotEnv,
  slotPort,
} from "../../../src/services/worktree/slotStore.ts";
import { makeMemoryDb } from "../../support/memoryDb.ts";
import { removeDir } from "../../support/removeDir.ts";
import { insertHistoryProject, insertHistoryThread } from "../../support/threadHistoryFixtures.ts";

let root: string;
let db: Database;

beforeEach(() => {
  root = NodeFS.realpathSync(NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "scuttle-slots-")));
  db = makeMemoryDb().db;
  insertHistoryProject(db, "p", "P");
});

afterEach(async () => {
  db.close();
  await removeDir(root);
});

const folder = (name: string): string => {
  const path = NodePath.join(root, name);
  NodeFS.mkdirSync(path, { recursive: true });
  return path;
};

const allocate = (path: string) => allocateSlot(db, { path, projectId: "p", rootPath: "/repo" });

const own = (path: string) =>
  db
    .query("INSERT INTO scuttle_worktrees (path, project_id, created_at) VALUES (?, 'p', '2026')")
    .run(path);

describe("worktree slots", () => {
  it("hands out the lowest free slot and gives a removed worktree's slot to the next one", () => {
    const [a, b, c] = [folder("a"), folder("b"), folder("c")];
    expect([a, b].map((path) => allocate(path)?.slot)).toEqual([1, 2]);
    releaseSlot(db, a);
    expect(allocate(c)?.slot).toBe(1);
    expect(readSlot(db, b)?.slot).toBe(2);
    expect(listSlots(db, "p").map((slot) => slot.path)).toEqual([c, b]);
  });

  it("keeps a worktree's slot when it is asked for again", () => {
    const [a, b] = [folder("a"), folder("b")];
    allocate(a);
    const held = allocate(b);
    releaseSlot(db, a);
    expect(allocate(b)).toEqual(held);
  });

  it("keeps slots across a restart", () => {
    const file = NodePath.join(root, "state.db");
    const [a, b] = [folder("a"), folder("b")];
    const open = () => {
      const opened = new Database(file, { create: true });
      applyScuttleMigrations(opened);
      return opened;
    };
    const first = open();
    insertHistoryProject(first, "p", "P");
    for (const path of [a, b]) allocateSlot(first, { path, projectId: "p", rootPath: "/repo" });
    releaseSlot(first, a);
    first.close();

    const second = open();
    reconcileSlots(second);
    expect(listSlots(second).map(({ slot, path }) => [slot, path])).toEqual([[2, b]]);
    second.close();
  });

  it("never gives two slots the same port, and stays below temporary ports", () => {
    const starts = Array.from({ length: MAX_SLOTS }, (_, index) => slotPort(index + 1));
    expect(new Set(starts.map((port) => port % PORTS_PER_SLOT)).size).toBe(1);
    expect(new Set(starts).size).toBe(MAX_SLOTS);
    expect(slotPort(MAX_SLOTS) + PORTS_PER_SLOT).toBeLessThan(32_768);
  });

  it("returns null once every slot is taken", () => {
    const insert = db.query(
      "INSERT INTO worktree_slots (path, slot, project_id, root_path, created_at) VALUES (?, ?, 'p', '/repo', '2026')",
    );
    for (let slot = 1; slot <= MAX_SLOTS; slot += 1) insert.run(`/taken/${slot}`, slot);
    expect(allocate(folder("late"))).toBeNull();
    releaseSlot(db, "/taken/300");
    expect(allocate(folder("late"))?.slot).toBe(300);
  });

  it("finds the slot from a folder inside the worktree, and none outside it", () => {
    const path = folder("tree");
    allocate(path);
    expect(findSlotForCwd(db, folder("tree/apps/web"))?.slot).toBe(1);
    expect(findSlotForCwd(db, folder("tree-2"))).toBeNull();
  });

  it.skipIf(process.platform === "win32")("treats a linked path as the same worktree", () => {
    const path = folder("real");
    NodeFS.symlinkSync(path, NodePath.join(root, "link"));
    allocate(path);
    expect(readSlot(db, NodePath.join(root, "link"))?.path).toBe(path);
  });

  it("gives older worktrees a slot and frees ones whose folder is gone", () => {
    const [old, gone, restorable] = [folder("old"), folder("gone"), folder("restorable")];
    allocate(gone);
    allocate(restorable);
    own(old);
    own(NodePath.join(root, "never-there"));
    insertHistoryThread(db, { id: "t", projectId: "p", title: "T", updatedAt: "2026" });
    db.query("UPDATE threads SET worktree_path = ? WHERE id = 't'").run(restorable);
    NodeFS.rmdirSync(gone);
    NodeFS.rmdirSync(restorable);

    reconcileSlots(db);
    expect(listSlots(db).map(({ slot, path }) => [slot, path])).toEqual([
      [1, old],
      [2, restorable],
    ]);
  });

  it("describes the slot to scripts", () => {
    const slot = allocate(folder("fix-login"));
    if (slot === null) throw new Error("no slot");
    expect(slotEnv(slot)).toEqual({
      SCUTTLE_SLOT: "1",
      SCUTTLE_PORT: "20020",
      SCUTTLE_WORKSPACE_NAME: "fix-login",
      SCUTTLE_ROOT_PATH: "/repo",
    });
    expect(conductorEnv(slot, "main")).toMatchObject({
      CONDUCTOR_PORT: "20020",
      CONDUCTOR_ROOT_PATH: "/repo",
      CONDUCTOR_DEFAULT_BRANCH: "main",
    });
  });
});
