import type { Database } from "bun:sqlite";
import type {
  CreateDesignCommentInput,
  DesignComment,
  UpdateDesignCommentInput,
} from "@scuttle/contracts";
import { DesignArtboardId, DesignCommentId, DesignFileId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import type * as EventBus from "../EventBus.ts";

interface CommentRow {
  readonly id: string;
  readonly file_id: string;
  readonly artboard_id: string;
  readonly node_id: string | null;
  readonly x: number;
  readonly y: number;
  readonly body: string;
  readonly resolved_at: string | null;
  readonly created_at: string;
}

const rowToComment = (row: CommentRow): DesignComment => ({
  id: DesignCommentId.make(row.id),
  fileId: DesignFileId.make(row.file_id),
  artboardId: DesignArtboardId.make(row.artboard_id),
  ...(row.node_id !== null ? { nodeId: row.node_id } : {}),
  x: row.x,
  y: row.y,
  body: row.body,
  state:
    row.resolved_at !== null ? { kind: "resolved", resolvedAt: row.resolved_at } : { kind: "open" },
  createdAt: row.created_at,
});

export const getComment = (db: Database, commentId: DesignCommentId): DesignComment | null => {
  const row = db
    .query<CommentRow, [string]>("SELECT * FROM design_comments WHERE id = ?")
    .get(commentId);
  return row ? rowToComment(row) : null;
};

export const listComments = (
  db: Database,
  fileId: DesignFileId,
  opts?: { readonly includeResolved?: boolean },
): ReadonlyArray<DesignComment> => {
  const sql = opts?.includeResolved
    ? "SELECT * FROM design_comments WHERE file_id = ? ORDER BY created_at ASC, rowid ASC"
    : "SELECT * FROM design_comments WHERE file_id = ? AND resolved_at IS NULL ORDER BY created_at ASC, rowid ASC";
  return db.query<CommentRow, [string]>(sql).all(fileId).map(rowToComment);
};

export const createComment = (
  db: Database,
  fileId: DesignFileId,
  input: CreateDesignCommentInput,
): DesignComment | null => {
  const artboard = db
    .query<{ readonly id: string }, [string, string]>(
      "SELECT id FROM design_artboards WHERE id = ? AND file_id = ?",
    )
    .get(input.artboardId, fileId);
  if (!artboard) return null;

  const id = DesignCommentId.make(`dcmt_${crypto.randomUUID().slice(0, 12)}`);
  const now = new Date().toISOString();
  db.transaction(() => {
    db.query(
      `INSERT INTO design_comments (id, file_id, artboard_id, node_id, x, y, body, resolved_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, NULL, ?)`,
    ).run(
      id,
      fileId,
      input.artboardId,
      input.nodeId ?? null,
      input.x,
      input.y,
      input.body.trim(),
      now,
    );
    db.query("UPDATE design_files SET updated_at = ? WHERE id = ?").run(now, fileId);
  })();
  return getComment(db, id);
};

export const updateComment = (
  db: Database,
  commentId: DesignCommentId,
  input: UpdateDesignCommentInput,
): DesignComment | null => {
  const current = getComment(db, commentId);
  if (!current) return null;

  const nextBody = input.body !== undefined ? input.body.trim() : current.body;
  const currentResolvedAt = current.state.kind === "resolved" ? current.state.resolvedAt : null;
  const nextResolvedAt =
    input.resolved === true
      ? (currentResolvedAt ?? new Date().toISOString())
      : input.resolved === false
        ? null
        : currentResolvedAt;

  db.query("UPDATE design_comments SET body = ?, resolved_at = ? WHERE id = ?").run(
    nextBody,
    nextResolvedAt,
    commentId,
  );
  return getComment(db, commentId);
};

export const deleteComment = (db: Database, commentId: DesignCommentId): DesignComment | null => {
  const current = getComment(db, commentId);
  if (!current) return null;
  db.query("DELETE FROM design_comments WHERE id = ?").run(commentId);
  return current;
};

export const makeDesignCommentOps = <E>(deps: {
  readonly db: Database;
  readonly eventBus: EventBus.EventBus["Service"];
  readonly requireFound: <T>(val: T | null, msg: string) => Effect.Effect<T, E>;
  readonly hasFile: (fileId: DesignFileId) => boolean;
}) => ({
  listComments: Effect.fn("DesignCanvasService.listComments")(function* (
    fileId: DesignFileId,
    opts?: { readonly includeResolved?: boolean },
  ) {
    yield* deps.requireFound(
      deps.hasFile(fileId) ? true : null,
      `Design file "${fileId}" was not found.`,
    );
    return listComments(deps.db, fileId, opts);
  }),
  getComment: Effect.fn("DesignCanvasService.getComment")(function* (commentId: DesignCommentId) {
    return yield* deps.requireFound(
      getComment(deps.db, commentId),
      `Design comment "${commentId}" was not found.`,
    );
  }),
  createComment: Effect.fn("DesignCanvasService.createComment")(function* (
    fileId: DesignFileId,
    input: CreateDesignCommentInput,
  ) {
    yield* deps.requireFound(
      deps.hasFile(fileId) ? true : null,
      `Design file "${fileId}" was not found.`,
    );
    const comment = yield* deps.requireFound(
      createComment(deps.db, fileId, input),
      `Design artboard "${input.artboardId}" was not found in file "${fileId}".`,
    );
    deps.eventBus.publishSync({ kind: "design.comment.upserted", comment });
    return comment;
  }),
  updateComment: Effect.fn("DesignCanvasService.updateComment")(function* (
    commentId: DesignCommentId,
    input: UpdateDesignCommentInput,
  ) {
    const comment = yield* deps.requireFound(
      updateComment(deps.db, commentId, input),
      `Design comment "${commentId}" was not found.`,
    );
    deps.eventBus.publishSync({ kind: "design.comment.upserted", comment });
    return comment;
  }),
  deleteComment: Effect.fn("DesignCanvasService.deleteComment")(function* (
    commentId: DesignCommentId,
  ) {
    const deleted = yield* deps.requireFound(
      deleteComment(deps.db, commentId),
      `Design comment "${commentId}" was not found.`,
    );
    deps.eventBus.publishSync({
      kind: "design.comment.deleted",
      fileId: deleted.fileId,
      commentId: deleted.id,
    });
  }),
});
