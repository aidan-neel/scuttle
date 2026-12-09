import type { Database } from "bun:sqlite";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import type { UpdateWorktreeSettingsInput, WorktreeSettings } from "@scuttle/contracts";
import * as Effect from "effect/Effect";
import { canonicalPath, canonicalPathAsync, isInsideDir } from "./gitWorktree.ts";

const ROOT_KEY = "worktree.root";
const PREFIX_KEY = "worktree.branch_prefix";
const ORIGIN_KEY = "worktree.start_from_origin";

const DEFAULT_BRANCH_PREFIX = "scuttle/";
const LEGACY_WORKTREE_ROOT = NodePath.join(NodeOS.homedir(), ".scuttle", "worktrees");

const readMeta = (db: Database, key: string): string | null =>
  db
    .query<{ readonly value: string }, [string]>("SELECT value FROM scuttle_meta WHERE key = ?")
    .get(key)?.value ?? null;

const writeMeta = (db: Database, key: string, value: string): void => {
  db.prepare(
    "INSERT INTO scuttle_meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
  ).run(key, value);
};

export const readWorktreeSettings = (db: Database, defaultRoot: string): WorktreeSettings => ({
  worktreeRoot: readMeta(db, ROOT_KEY) ?? defaultRoot,
  branchPrefix: readMeta(db, PREFIX_KEY) ?? DEFAULT_BRANCH_PREFIX,
  startFromOrigin: readMeta(db, ORIGIN_KEY) !== "0",
});

const expandHome = (value: string): string =>
  value === "~"
    ? NodeOS.homedir()
    : value.startsWith("~/")
      ? NodePath.join(NodeOS.homedir(), value.slice(2))
      : value;

export const validateWorktreeSettingsInput = (
  input: UpdateWorktreeSettingsInput,
):
  | { readonly ok: true; readonly root?: string }
  | { readonly ok: false; readonly error: string } => {
  if (input.worktreeRoot === undefined) return { ok: true };
  const root = expandHome(input.worktreeRoot.trim());
  if (!NodePath.isAbsolute(root)) {
    return { ok: false, error: `Worktree root must be an absolute path, got "${root}".` };
  }
  return { ok: true, root: NodePath.resolve(root) };
};

export const writeWorktreeSettings = (
  db: Database,
  input: UpdateWorktreeSettingsInput,
  root: string | undefined,
): void => {
  db.transaction(() => {
    if (root !== undefined) writeMeta(db, ROOT_KEY, root);
    if (input.branchPrefix !== undefined) writeMeta(db, PREFIX_KEY, input.branchPrefix);
    if (input.startFromOrigin !== undefined) {
      writeMeta(db, ORIGIN_KEY, input.startFromOrigin ? "1" : "0");
    }
  })();
};

interface CreatedBranch {
  readonly branch: string;
  readonly startSha: string;
}

export const recordOwnedWorktree = (
  db: Database,
  path: string,
  projectId: string,
  created: CreatedBranch,
): void => {
  db.prepare(
    "INSERT OR REPLACE INTO scuttle_worktrees (path, project_id, created_at, created_branch, start_sha) VALUES (?, ?, ?, ?, ?)",
  ).run(canonicalPath(path), projectId, new Date().toISOString(), created.branch, created.startSha);
};

/** Null for worktrees recorded before Scuttle tracked the branch it created. */
export const readCreatedBranch = (db: Database, path: string): CreatedBranch | null =>
  db
    .query<CreatedBranch, [string]>(
      `SELECT created_branch AS branch, start_sha AS startSha FROM scuttle_worktrees
       WHERE path = ? AND created_branch IS NOT NULL AND start_sha IS NOT NULL`,
    )
    .get(canonicalPath(path));

export const forgetOwnedWorktree = (db: Database, path: string): void => {
  db.prepare("DELETE FROM scuttle_worktrees WHERE path = ?").run(canonicalPath(path));
};

const FOLDER_KEPT_CODES = new Set(["ENOENT", "ENOTEMPTY", "EEXIST"]);

const isFolderKept = (cause: unknown) =>
  cause instanceof Error && "code" in cause && FOLDER_KEPT_CODES.has(String(cause.code));

export const removeEmptyWorktreeFolder = (worktreePath: string, worktreeRoot: string) =>
  Effect.try({
    try: () => {
      if (NodeFS.existsSync(worktreePath)) return;
      const folder = canonicalPath(NodePath.dirname(worktreePath));
      const roots = [worktreeRoot, LEGACY_WORKTREE_ROOT].map(canonicalPath);
      if (!roots.includes(folder)) NodeFS.rmdirSync(folder);
    },
    catch: (cause) => cause,
  }).pipe(
    Effect.catch((cause) =>
      isFolderKept(cause)
        ? Effect.void
        : Effect.logWarning("Could not remove an empty worktree folder", { worktreePath, cause }),
    ),
  );

export const isOwnedWorktree = (db: Database, path: string): boolean => {
  const recorded =
    db
      .query<{ readonly present: number }, [string]>(
        "SELECT 1 AS present FROM scuttle_worktrees WHERE path = ?",
      )
      .get(canonicalPath(path)) !== null;
  return recorded || isInsideDir(path, LEGACY_WORKTREE_ROOT);
};

interface ThreadRef {
  readonly id: string;
  readonly title: string;
}

const worktreeThreadRows = (db: Database) =>
  db
    .query<ThreadRef & { readonly worktree_path: string }, []>(
      "SELECT id, title, worktree_path FROM threads WHERE worktree_path IS NOT NULL",
    )
    .all();

export const threadsUsingWorktree = (
  db: Database,
  path: string,
  excludeThreadId?: string,
): ReadonlyArray<ThreadRef> => {
  const target = canonicalPath(path);
  return worktreeThreadRows(db)
    .filter((row) => row.id !== excludeThreadId && canonicalPath(row.worktree_path) === target)
    .map((row) => ({ id: row.id, title: row.title }));
};

/** Threads keyed by canonical worktree path, resolving each distinct path once. */
export const threadsByWorktreePath = Effect.fn("worktreeSettings.threadsByWorktreePath")(function* (
  db: Database,
) {
  const rows = worktreeThreadRows(db);
  const distinct = [...new Set(rows.map((row) => row.worktree_path))];
  const resolved = yield* Effect.forEach(distinct, canonicalPathAsync, { concurrency: 16 });
  const canonical = new Map(distinct.map((path, index) => [path, resolved[index] ?? path]));
  const byPath = new Map<string, ThreadRef[]>();
  for (const row of rows) {
    const key = canonical.get(row.worktree_path) ?? row.worktree_path;
    const users = byPath.get(key) ?? [];
    users.push({ id: row.id, title: row.title });
    byPath.set(key, users);
  }

  return byPath;
});
