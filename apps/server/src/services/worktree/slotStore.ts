import type { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import type { WorktreeSlot } from "@scuttle/contracts";
import { ProjectId } from "@scuttle/shared/ids";

const PORT_BASE = 20_000;
export const PORTS_PER_SLOT = 20;
// Keeps the last slot's ports under 32768, where Linux starts handing out temporary ones.
export const MAX_SLOTS = 600;

export const slotPort = (slot: number): number => PORT_BASE + slot * PORTS_PER_SLOT;

export const isSlotPort = (slot: Pick<WorktreeSlot, "port" | "portCount">, port: number) =>
  port >= slot.port && port < slot.port + slot.portCount;

/** Resolves links in the part of `path` that exists, so a deleted worktree keeps the same key. */
export const slotPathKey = (path: string): string => {
  let existing = NodePath.resolve(path);
  const missing: string[] = [];
  while (!NodeFS.existsSync(existing)) {
    const parent = NodePath.dirname(existing);
    if (parent === existing) return NodePath.resolve(path);
    missing.unshift(NodePath.basename(existing));
    existing = parent;
  }
  return NodePath.join(NodeFS.realpathSync(existing), ...missing);
};

interface SlotRow {
  readonly path: string;
  readonly slot: number;
  readonly project_id: string;
  readonly root_path: string;
}

const COLUMNS = "path, slot, project_id, root_path";

const toSlot = (row: SlotRow): WorktreeSlot => ({
  slot: row.slot,
  port: slotPort(row.slot),
  portCount: PORTS_PER_SLOT,
  path: row.path,
  workspaceName: NodePath.basename(row.path),
  rootPath: row.root_path,
  projectId: ProjectId.make(row.project_id),
});

const readByKey = (db: Database, key: string): WorktreeSlot | null => {
  const row = db
    .query<SlotRow, [string]>(`SELECT ${COLUMNS} FROM worktree_slots WHERE path = ?`)
    .get(key);
  return row === null ? null : toSlot(row);
};

export const readSlot = (db: Database, path: string): WorktreeSlot | null =>
  readByKey(db, slotPathKey(path));

export const listSlots = (db: Database, projectId?: string): ReadonlyArray<WorktreeSlot> =>
  (projectId === undefined
    ? db.query<SlotRow, []>(`SELECT ${COLUMNS} FROM worktree_slots ORDER BY slot`).all()
    : db
        .query<SlotRow, [string]>(
          `SELECT ${COLUMNS} FROM worktree_slots WHERE project_id = ? ORDER BY slot`,
        )
        .all(projectId)
  ).map(toSlot);

const lowestFreeSlot = (db: Database): number | null => {
  const taken = new Set(
    db
      .query<{ readonly slot: number }, []>("SELECT slot FROM worktree_slots")
      .all()
      .map((row) => row.slot),
  );
  for (let slot = 1; slot <= MAX_SLOTS; slot += 1) if (!taken.has(slot)) return slot;
  return null;
};

/** The worktree's own slot if it has one, else the lowest free one. Null when all are taken. */
export const allocateSlot = (
  db: Database,
  input: { readonly path: string; readonly projectId: string; readonly rootPath: string },
): WorktreeSlot | null =>
  db
    .transaction(() => {
      const key = slotPathKey(input.path);
      const held = readByKey(db, key);
      const slot = held?.slot ?? lowestFreeSlot(db);
      if (slot === null) return null;
      db.query(
        `INSERT INTO worktree_slots (path, slot, project_id, root_path, created_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(path) DO UPDATE SET project_id = excluded.project_id, root_path = excluded.root_path`,
      ).run(key, slot, input.projectId, input.rootPath, new Date().toISOString());
      return readByKey(db, key);
    })
    .immediate();

export const releaseSlot = (db: Database, path: string): void => {
  db.query("DELETE FROM worktree_slots WHERE path = ?").run(slotPathKey(path));
};

/** The slot of the worktree that holds `cwd`, which may be a folder deep inside it. */
export const findSlotForCwd = (db: Database, cwd: string): WorktreeSlot | null => {
  let folder = slotPathKey(cwd);
  for (;;) {
    const slot = readByKey(db, folder);
    if (slot !== null) return slot;
    const parent = NodePath.dirname(folder);
    if (parent === folder) return null;
    folder = parent;
  }
};

/**
 * Gives worktrees made before slots existed one, and frees slots whose folder is gone. A thread can
 * still restore its missing worktree, so that slot stays reserved.
 */
export const reconcileSlots = (db: Database): void => {
  db.transaction(() => {
    const wanted = new Set(
      db
        .query<{ readonly worktree_path: string }, []>(
          "SELECT DISTINCT worktree_path FROM threads WHERE worktree_path IS NOT NULL",
        )
        .all()
        .map((row) => slotPathKey(row.worktree_path)),
    );
    for (const { path } of listSlots(db)) {
      if (!wanted.has(path) && !NodeFS.existsSync(path)) releaseSlot(db, path);
    }
    const owned = db
      .query<{ readonly path: string; readonly project_id: string; readonly root: string }, []>(
        `SELECT w.path, w.project_id, p.path AS root FROM scuttle_worktrees w
         JOIN projects p ON p.id = w.project_id ORDER BY w.created_at, w.path`,
      )
      .all();
    for (const { path, project_id: projectId, root: rootPath } of owned) {
      if (NodeFS.existsSync(path)) allocateSlot(db, { path, projectId, rootPath });
    }
  })();
};

export const slotEnv = (slot: WorktreeSlot): Readonly<Record<string, string>> => ({
  SCUTTLE_SLOT: String(slot.slot),
  SCUTTLE_PORT: String(slot.port),
  SCUTTLE_WORKSPACE_NAME: slot.workspaceName,
  SCUTTLE_ROOT_PATH: slot.rootPath,
});

/** What scripts written for Conductor expect to find. */
export const conductorEnv = (
  slot: WorktreeSlot,
  defaultBranch: string,
): Readonly<Record<string, string>> => ({
  CONDUCTOR_WORKSPACE_NAME: slot.workspaceName,
  CONDUCTOR_WORKSPACE_PATH: slot.path,
  CONDUCTOR_ROOT_PATH: slot.rootPath,
  CONDUCTOR_DEFAULT_BRANCH: defaultBranch,
  CONDUCTOR_PORT: String(slot.port),
  CONDUCTOR_IS_LOCAL: "1",
});
