import { omitUndefined } from "@scuttle/shared/object";
import type { Database } from "bun:sqlite";
import type {
  CreateDesignArtboardInput,
  CreateDesignFileInput,
  CreateDesignPageInput,
  DesignArtboard,
  DesignFile,
  DesignFileDetail,
  DesignPage,
  DesignSelection,
  DesignToken,
  UpdateDesignArtboardInput,
  UpdateDesignSelectionInput,
  UpsertDesignTokensInput,
} from "@scuttle/contracts";
import {
  DesignArtboardId,
  DesignFileId,
  DesignPageId,
  ProjectId,
  ThreadId,
} from "@scuttle/shared/ids";
import { listComments } from "./designComments.ts";
import { ensureNodeIds } from "./designHtmlOps.ts";

interface FileRow {
  readonly id: string;
  readonly project_id: string | null;
  readonly thread_id: string | null;
  readonly name: string;
  readonly page_count: number;
  readonly artboard_count: number;
  readonly created_at: string;
  readonly updated_at: string;
}

interface PageRow {
  readonly id: string;
  readonly file_id: string;
  readonly name: string;
  readonly order_index: number;
  readonly created_at: string;
  readonly updated_at: string;
}

interface TokenRow {
  readonly name: string;
  readonly value: string;
  readonly token_group: string | null;
}

interface ArtboardRow {
  readonly id: string;
  readonly file_id: string;
  readonly page_id: string;
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly fit_content: number;
  readonly background: string;
  readonly html: string;
  readonly css: string;
  readonly working: number;
  readonly created_at: string;
  readonly updated_at: string;
}

const ARTBOARD_GAP_PX = 80;
const DEFAULT_WIDTH = 1440;
const DEFAULT_HEIGHT = 900;
const DEFAULT_BACKGROUND = "#ffffff";

const selectionStore = new WeakMap<Database, Map<DesignFileId, DesignSelection>>();

const getSelectionMap = (db: Database): Map<DesignFileId, DesignSelection> => {
  let map = selectionStore.get(db);
  if (!map) {
    map = new Map();
    selectionStore.set(db, map);
  }
  return map;
};

const rowToFile = (row: FileRow): DesignFile => ({
  id: DesignFileId.make(row.id),
  ...(row.project_id ? { projectId: ProjectId.make(row.project_id) } : {}),
  ...(row.thread_id ? { threadId: ThreadId.make(row.thread_id) } : {}),
  name: row.name,
  pageCount: row.page_count,
  artboardCount: row.artboard_count,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const rowToPage = (row: PageRow): DesignPage => ({
  id: DesignPageId.make(row.id),
  fileId: DesignFileId.make(row.file_id),
  name: row.name,
  orderIndex: row.order_index,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const rowToToken = (row: TokenRow): DesignToken => ({
  name: row.name,
  value: row.value,
  ...(row.token_group !== null ? { group: row.token_group } : {}),
});

const rowToArtboard = (row: ArtboardRow): DesignArtboard => ({
  id: DesignArtboardId.make(row.id),
  fileId: DesignFileId.make(row.file_id),
  pageId: DesignPageId.make(row.page_id),
  name: row.name,
  x: row.x,
  y: row.y,
  width: row.width,
  height: row.height,
  fitContent: row.fit_content !== 0,
  background: row.background,
  html: row.html,
  css: row.css,
  working: row.working !== 0,
  createdAt: row.created_at,
  updatedAt: row.updated_at,
});

const FILE_SELECT = `
  SELECT
    f.id,
    f.project_id,
    f.thread_id,
    f.name,
    (SELECT COUNT(*) FROM design_pages p WHERE p.file_id = f.id) AS page_count,
    (SELECT COUNT(*) FROM design_artboards a WHERE a.file_id = f.id) AS artboard_count,
    f.created_at,
    f.updated_at
  FROM design_files f
`;

export const getFileById = (db: Database, fileId: DesignFileId): DesignFile | null => {
  const row = db.query<FileRow, [string]>(`${FILE_SELECT} WHERE f.id = ?`).get(fileId);
  return row ? rowToFile(row) : null;
};

export interface ListDesignFilesFilter {
  readonly projectId?: ProjectId;
  readonly threadId?: ThreadId;
}

export const listFiles = (
  db: Database,
  filter?: ListDesignFilesFilter,
): ReadonlyArray<DesignFile> => {
  const clauses: string[] = [];
  const params: string[] = [];
  if (filter?.projectId) {
    clauses.push("f.project_id = ?");
    params.push(filter.projectId);
  }
  if (filter?.threadId) {
    clauses.push("f.thread_id = ?");
    params.push(filter.threadId);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const rows = db
    .query<FileRow, string[]>(`${FILE_SELECT} ${where} ORDER BY f.updated_at DESC, f.rowid DESC`)
    .all(...params);
  return rows.map(rowToFile);
};

export const createFile = (
  db: Database,
  input: CreateDesignFileInput,
): DesignFileDetail & { readonly defaultPage: DesignPage } => {
  const now = new Date().toISOString();
  const fileId = DesignFileId.make(`dfile_${crypto.randomUUID().slice(0, 12)}`);
  const pageId = DesignPageId.make(`dpage_${crypto.randomUUID().slice(0, 12)}`);
  const name = input.name.trim();

  db.transaction(() => {
    db.query(
      `INSERT INTO design_files (id, project_id, thread_id, name, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(fileId, input.projectId ?? null, input.threadId ?? null, name, now, now);

    db.query(
      `INSERT INTO design_pages (id, file_id, name, order_index, created_at, updated_at)
       VALUES (?, ?, 'Page 1', 0, ?, ?)`,
    ).run(pageId, fileId, now, now);
  })();

  const file = getFileById(db, fileId)!;
  const pageRow = db
    .query<PageRow, [string]>("SELECT * FROM design_pages WHERE id = ?")
    .get(pageId)!;
  const defaultPage = rowToPage(pageRow);
  return { file, defaultPage, pages: [defaultPage], tokens: [], artboards: [], comments: [] };
};

export const listTokensByFile = (db: Database, fileId: DesignFileId): ReadonlyArray<DesignToken> =>
  db
    .query<TokenRow, [string]>(
      "SELECT name, value, token_group FROM design_tokens WHERE file_id = ? ORDER BY token_group ASC, name ASC",
    )
    .all(fileId)
    .map(rowToToken);

export const getFileDetail = (db: Database, fileId: DesignFileId): DesignFileDetail | null => {
  const file = getFileById(db, fileId);
  if (!file) return null;
  const pages = db
    .query<PageRow, [string]>(
      "SELECT * FROM design_pages WHERE file_id = ? ORDER BY order_index ASC, created_at ASC",
    )
    .all(fileId)
    .map(rowToPage);
  const tokens = listTokensByFile(db, fileId);
  const artboards = db
    .query<ArtboardRow, [string]>(
      "SELECT * FROM design_artboards WHERE file_id = ? ORDER BY created_at ASC, rowid ASC",
    )
    .all(fileId)
    .map(rowToArtboard);
  const comments = listComments(db, fileId, { includeResolved: true });
  const selection = getSelectionMap(db).get(fileId);
  return {
    file,
    pages,
    tokens,
    artboards,
    comments,
    ...omitUndefined({ selection }),
  };
};

export const deleteFile = (db: Database, fileId: DesignFileId): boolean => {
  const result = db.query("DELETE FROM design_files WHERE id = ?").run(fileId);
  getSelectionMap(db).delete(fileId);
  return result.changes > 0;
};

export const createPage = (
  db: Database,
  fileId: DesignFileId,
  input: CreateDesignPageInput,
): DesignPage | null => {
  if (!getFileById(db, fileId)) return null;
  const now = new Date().toISOString();
  const pageId = DesignPageId.make(`dpage_${crypto.randomUUID().slice(0, 12)}`);
  const maxRow = db
    .query<{ readonly max_idx: number | null }, [string]>(
      "SELECT MAX(order_index) AS max_idx FROM design_pages WHERE file_id = ?",
    )
    .get(fileId);
  const nextIndex = (maxRow?.max_idx ?? -1) + 1;

  db.transaction(() => {
    db.query(
      `INSERT INTO design_pages (id, file_id, name, order_index, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(pageId, fileId, input.name.trim(), nextIndex, now, now);
    db.query("UPDATE design_files SET updated_at = ? WHERE id = ?").run(now, fileId);
  })();

  const row = db.query<PageRow, [string]>("SELECT * FROM design_pages WHERE id = ?").get(pageId)!;
  return rowToPage(row);
};

export const upsertTokens = (
  db: Database,
  fileId: DesignFileId,
  input: UpsertDesignTokensInput,
): ReadonlyArray<DesignToken> | null => {
  if (!getFileById(db, fileId)) return null;
  const now = new Date().toISOString();
  db.transaction(() => {
    const stmt = db.query(
      `INSERT INTO design_tokens (file_id, name, value, token_group)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(file_id, name) DO UPDATE SET
         value = excluded.value,
         token_group = excluded.token_group`,
    );
    for (const token of input.tokens) {
      stmt.run(fileId, token.name.trim(), token.value.trim(), token.group?.trim() ?? null);
    }
    db.query("UPDATE design_files SET updated_at = ? WHERE id = ?").run(now, fileId);
  })();
  return listTokensByFile(db, fileId);
};

const resolveTargetPageId = (
  db: Database,
  fileId: DesignFileId,
  requestedPageId?: DesignPageId,
): DesignPageId | null => {
  if (requestedPageId) {
    const row = db
      .query<{ readonly id: string }, [string, string]>(
        "SELECT id FROM design_pages WHERE id = ? AND file_id = ?",
      )
      .get(requestedPageId, fileId);
    return row ? DesignPageId.make(row.id) : null;
  }
  const first = db
    .query<{ readonly id: string }, [string]>(
      "SELECT id FROM design_pages WHERE file_id = ? ORDER BY order_index ASC, created_at ASC LIMIT 1",
    )
    .get(fileId);
  if (first) return DesignPageId.make(first.id);
  const created = createPage(db, fileId, { name: "Page 1" });
  return created?.id ?? null;
};

export const createArtboard = (
  db: Database,
  fileId: DesignFileId,
  input: CreateDesignArtboardInput,
): DesignArtboard | null => {
  if (!getFileById(db, fileId)) return null;
  const pageId = resolveTargetPageId(db, fileId, input.pageId);
  if (!pageId) return null;

  const existing = db
    .query<{ readonly x: number; readonly width: number }, [string]>(
      "SELECT x, width FROM design_artboards WHERE page_id = ?",
    )
    .all(pageId);
  const autoX =
    existing.length === 0
      ? 0
      : Math.max(...existing.map((item) => item.x + item.width)) + ARTBOARD_GAP_PX;

  const now = new Date().toISOString();
  const id = DesignArtboardId.make(`dart_${crypto.randomUUID().slice(0, 12)}`);
  const initialHtml = input.html ? ensureNodeIds(input.html).html : "";

  db.transaction(() => {
    db.query(
      `INSERT INTO design_artboards (
         id, file_id, page_id, name, x, y, width, height, fit_content, background, html, css, working, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
    ).run(
      id,
      fileId,
      pageId,
      input.name.trim(),
      input.x ?? autoX,
      input.y ?? 0,
      input.width ?? DEFAULT_WIDTH,
      input.height ?? DEFAULT_HEIGHT,
      input.fitContent ? 1 : 0,
      input.background ?? DEFAULT_BACKGROUND,
      initialHtml,
      input.css ?? "",
      now,
      now,
    );
    db.query("UPDATE design_pages SET updated_at = ? WHERE id = ?").run(now, pageId);
    db.query("UPDATE design_files SET updated_at = ? WHERE id = ?").run(now, fileId);
  })();

  return getArtboard(db, id);
};

export const getArtboard = (db: Database, artboardId: DesignArtboardId): DesignArtboard | null => {
  const row = db
    .query<ArtboardRow, [string]>("SELECT * FROM design_artboards WHERE id = ?")
    .get(artboardId);
  return row ? rowToArtboard(row) : null;
};

export const updateArtboard = (
  db: Database,
  artboardId: DesignArtboardId,
  input: UpdateDesignArtboardInput,
): DesignArtboard | null => {
  const current = getArtboard(db, artboardId);
  if (!current) return null;
  const now = new Date().toISOString();
  const nextHtml = input.html !== undefined ? ensureNodeIds(input.html).html : current.html;

  db.transaction(() => {
    db.query(
      `UPDATE design_artboards
       SET name = ?, x = ?, y = ?, width = ?, height = ?, fit_content = ?, background = ?, html = ?, css = ?, working = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      input.name !== undefined ? input.name.trim() : current.name,
      input.x ?? current.x,
      input.y ?? current.y,
      input.width ?? current.width,
      input.height ?? current.height,
      (input.fitContent ?? current.fitContent) ? 1 : 0,
      input.background ?? current.background,
      nextHtml,
      input.css ?? current.css,
      (input.working ?? current.working) ? 1 : 0,
      now,
      artboardId,
    );
    db.query("UPDATE design_files SET updated_at = ? WHERE id = ?").run(now, current.fileId);
  })();

  return getArtboard(db, artboardId);
};

export const deleteArtboard = (
  db: Database,
  artboardId: DesignArtboardId,
): DesignArtboard | null => {
  const current = getArtboard(db, artboardId);
  if (!current) return null;
  const now = new Date().toISOString();
  db.transaction(() => {
    db.query("DELETE FROM design_artboards WHERE id = ?").run(artboardId);
    db.query("UPDATE design_files SET updated_at = ? WHERE id = ?").run(now, current.fileId);
  })();
  return current;
};

export const listWorkingArtboardIds = (
  db: Database,
  threadId: ThreadId,
): ReadonlyArray<DesignArtboardId> =>
  db
    .query<{ readonly id: string }, [string]>(
      "SELECT a.id FROM design_artboards a JOIN design_files f ON f.id = a.file_id WHERE f.thread_id = ? AND a.working = 1",
    )
    .all(threadId)
    .map((row) => DesignArtboardId.make(row.id));

export const setWorkingState = (
  db: Database,
  artboardIds: ReadonlyArray<DesignArtboardId>,
  working: boolean,
): ReadonlyArray<DesignArtboard> => {
  const now = new Date().toISOString();
  const updated: DesignArtboard[] = [];
  db.transaction(() => {
    for (const id of artboardIds) {
      const current = getArtboard(db, id);
      if (!current) continue;
      db.query("UPDATE design_artboards SET working = ?, updated_at = ? WHERE id = ?").run(
        working ? 1 : 0,
        now,
        id,
      );
      const next = getArtboard(db, id);
      if (next) updated.push(next);
    }
  })();
  return updated;
};

export const setSelection = (
  db: Database,
  fileId: DesignFileId,
  input: UpdateDesignSelectionInput,
): DesignSelection | null => {
  if (!getFileById(db, fileId)) return null;
  const selection: DesignSelection = {
    fileId,
    ...omitUndefined({
      pageId: input.pageId || undefined,
      artboardId: input.artboardId || undefined,
    }),
    nodeIds: [...input.nodeIds],
    updatedAt: new Date().toISOString(),
  };
  getSelectionMap(db).set(fileId, selection);
  return selection;
};

export const getSelection = (db: Database, fileId: DesignFileId): DesignSelection | null => {
  if (!getFileById(db, fileId)) return null;
  return (
    getSelectionMap(db).get(fileId) ?? {
      fileId,
      nodeIds: [],
      updatedAt: new Date(0).toISOString(),
    }
  );
};
