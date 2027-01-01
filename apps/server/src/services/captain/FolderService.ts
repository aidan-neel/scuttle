import {
  BulkThreadActionRequest,
  CreateFolderRequest,
  UpdateFolderRequest,
  Folder,
} from "@scuttle/contracts";
import { FolderId, ThreadId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { SqliteDatabase } from "../../persistence/Sqlite.ts";
import { EventBus } from "../EventBus.ts";
import { assignCrew } from "./CaptainService.ts";
import { attempt, captainOf, invalid, openWatch } from "./captainError.ts";

const columns =
  "id,name,color,sort_order AS sortOrder,collapsed,created_at AS createdAt,updated_at AS updatedAt";
const decode = (row: { collapsed: number }) =>
  Schema.decodeUnknownSync(Folder)({ ...row, collapsed: !!row.collapsed });
const tagsSchema = Schema.Array(Schema.NonEmptyString);
const make = Effect.gen(function* () {
  const { db } = yield* SqliteDatabase;
  const bus = yield* EventBus;
  const changed = () => bus.publishSync({ kind: "folders.changed" });
  const folders = () =>
    db
      .query<{ collapsed: number }, []>(`SELECT ${columns} FROM folders ORDER BY sort_order,rowid`)
      .all()
      .map(decode);
  const mutate = <T>(run: () => T) =>
    attempt(() => {
      const result = db.transaction(run)();
      changed();
      return result;
    });
  const createFolder = Effect.fn("FolderService.createFolder")((input: CreateFolderRequest) =>
    mutate(() => {
      const a = Schema.decodeUnknownSync(CreateFolderRequest)(input);
      const now = new Date().toISOString();
      const row = db
        .query<
          { collapsed: number },
          (string | number | null)[]
        >(`INSERT INTO folders(id,name,color,sort_order,created_at,updated_at)
 VALUES(?,?,?,coalesce(?,(SELECT max(sort_order)+1 FROM folders),0),?,?) RETURNING ${columns}`)
        .get(
          FolderId.make(crypto.randomUUID()),
          a.name,
          a.color ?? null,
          a.sortOrder ?? null,
          now,
          now,
        );
      return decode(row ?? invalid("Could not create folder."));
    }),
  );
  const updateFolder = Effect.fn("FolderService.updateFolder")(
    (id: FolderId, input: UpdateFolderRequest) =>
      mutate(() => {
        const patch = Schema.decodeUnknownSync(UpdateFolderRequest)(input);
        const row = db
          .query<
            { collapsed: number },
            (string | number | null)[]
          >(`UPDATE folders SET name=coalesce(?,name),
 color=CASE WHEN ? THEN ? ELSE color END,sort_order=coalesce(?,sort_order),collapsed=coalesce(?,collapsed),updated_at=?
 WHERE id=? RETURNING ${columns}`)
          .get(
            patch.name ?? null,
            Number(patch.color !== undefined),
            patch.color ?? null,
            patch.sortOrder ?? null,
            patch.collapsed === undefined ? null : Number(patch.collapsed),
            new Date().toISOString(),
            id,
          );
        return decode(row ?? invalid("Folder not found."));
      }),
  );
  const reorderFolders = Effect.fn("FolderService.reorderFolders")((ids: readonly FolderId[]) =>
    mutate(() => {
      const all = folders();
      const unique = new Set(ids);
      if (ids.length !== all.length || all.some((f) => !unique.has(f.id)))
        invalid("Expected every folder exactly once.");
      const now = new Date().toISOString();
      const update = db.query("UPDATE folders SET sort_order=?,updated_at=? WHERE id=?");
      ids.forEach((id, index) => update.run(index, now, id));
      return folders();
    }),
  );
  const setTags = (id: ThreadId, tags: readonly string[]) => {
    const values = Schema.decodeUnknownSync(tagsSchema)(tags);
    if (
      !db
        .query("UPDATE threads SET tags_json=? WHERE id=?")
        .run(JSON.stringify([...new Set(values)]), id).changes
    )
      invalid("Thread not found.");
  };
  const settle = (id: ThreadId, settled: boolean) => {
    if (
      !db
        .query("UPDATE threads SET settled_at=? WHERE id=?")
        .run(settled ? new Date().toISOString() : null, id).changes
    )
      invalid("Thread not found.");
  };
  const bulk = (input: BulkThreadActionRequest) =>
    attempt(() => {
      const a = Schema.decodeUnknownSync(BulkThreadActionRequest)(input);
      const owners = new Set<ThreadId>();
      const now = new Date().toISOString();
      db.transaction(() => {
        for (const id of new Set(a.threadIds)) {
          const owner = captainOf(db, id);
          if (owner) owners.add(owner);
          switch (a.action) {
            case "folder":
              db.query("UPDATE threads SET folder_id=? WHERE id=?").run(a.folderId, id);
              break;
            case "pin":
              if (a.pinned) {
                db.query(`UPDATE threads SET pinned=1,pinned_at=coalesce(pinned_at,?),archived_at=NULL,
                  snoozed_until=NULL,snooze_wake_message=NULL,settled_at=NULL WHERE id=?`).run(
                  now,
                  id,
                );
              } else {
                db.query("UPDATE threads SET pinned=0,pinned_at=NULL WHERE id=?").run(id);
              }
              break;
            case "settle":
              settle(id, true);
              break;
            case "archive":
              db.query(
                "UPDATE threads SET archived_at=?,snoozed_until=NULL,snooze_wake_message=NULL WHERE id=?",
              ).run(now, id);
              break;
            case "delete":
              db.query("DELETE FROM threads WHERE id=?").run(id);
              break;
            case "captain":
              assignCrew(db, id, a.captainThreadId);
              if (a.captainThreadId) owners.add(a.captainThreadId);
              break;
            case "tag": {
              const row = db
                .query<{ tags_json: string }, [string]>("SELECT tags_json FROM threads WHERE id=?")
                .get(id);
              const tags = Schema.decodeUnknownSync(tagsSchema)(JSON.parse(row?.tags_json ?? "[]"));
              setTags(id, a.remove ? tags.filter((tag) => tag !== a.tag) : [...tags, a.tag]);
              break;
            }
          }
        }
      })();
      changed();
      for (const threadId of owners) bus.publishSync({ kind: "thread.captain.changed", threadId });
    });
  return {
    createFolder,
    updateFolder,
    reorderFolders,
    listFolders: Effect.fn("FolderService.listFolders")(() => attempt(folders)),
    deleteFolder: Effect.fn("FolderService.deleteFolder")((id: FolderId) =>
      mutate(() => {
        if (!db.query("DELETE FROM folders WHERE id=?").run(id).changes)
          invalid("Folder not found.");
      }),
    ),
    setThreadFolder: Effect.fn("FolderService.setThreadFolder")(
      (id: ThreadId, folderId: FolderId | null) =>
        bulk({ action: "folder", threadIds: [id], folderId }),
    ),
    setThreadPinned: Effect.fn("FolderService.setThreadPinned")((id: ThreadId, pinned: boolean) =>
      bulk({ action: "pin", threadIds: [id], pinned }),
    ),
    setThreadTags: Effect.fn("FolderService.setThreadTags")(
      (id: ThreadId, tags: readonly string[]) => mutate(() => setTags(id, tags)),
    ),
    setThreadSettled: Effect.fn("FolderService.setThreadSettled")(
      (id: ThreadId, settled: boolean) => mutate(() => settle(id, settled)),
    ),
    applyBulkAction: Effect.fn("FolderService.applyBulkAction")(bulk),
    archiveSettledWithoutOpenPrs: Effect.fn("FolderService.archiveSettledWithoutOpenPrs")(() =>
      mutate(() =>
        db
          .query<
            { id: string },
            [string]
          >(`UPDATE threads SET archived_at=?,snoozed_until=NULL,snooze_wake_message=NULL WHERE settled_at IS NOT NULL AND archived_at IS NULL
 AND NOT EXISTS(SELECT 1 FROM pr_watches WHERE thread_id=threads.id AND ${openWatch}) RETURNING id`)
          .all(new Date().toISOString())
          .map((row) => ThreadId.make(row.id)),
      ),
    ),
  };
});
export class FolderService extends Context.Service<FolderService, Effect.Success<typeof make>>()(
  "scuttle/server/FolderService",
) {}
export const layer = Layer.effect(FolderService, make);
