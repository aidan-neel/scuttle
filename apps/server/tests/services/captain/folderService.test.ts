import { expect, it } from "bun:test";
import type { ServerPushEvent } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Config from "../../../src/config.ts";
import * as Sqlite from "../../../src/persistence/Sqlite.ts";
import * as Events from "../../../src/services/EventBus.ts";
import { seedThread } from "../design/designTestLayer.ts";
import * as Awake from "../../../src/services/keepAwake.ts";
import * as Captain from "../../../src/services/captain/CaptainService.ts";
import * as Folder from "../../../src/services/captain/FolderService.ts";
const base = Layer.mergeAll(
  Sqlite.layer.pipe(Layer.provide(Config.layer({ dbPath: ":memory:" }))),
  Events.layer,
  Awake.makeLayer(() => null),
);
const layer = Layer.merge(Captain.layer, Folder.layer).pipe(Layer.provideMerge(base));
const root = ThreadId.make("root"),
  crew = ThreadId.make("crew");
const setup = Effect.gen(function* () {
  const { db } = yield* Sqlite.SqliteDatabase;
  const events: ServerPushEvent[] = [];
  (yield* Events.EventBus).subscribe((e) => events.push(e));
  for (const id of [root, crew]) seedThread(db, id, "project");
  db.run(`INSERT INTO turns(id,thread_id,seq,user_message,assistant_message,status,started_at,model_selection_json)
 VALUES ('turn','root',1,'original','reply','completed','2026-01-01','{}')`);
  return { db, events, svc: yield* Folder.FolderService, captains: yield* Captain.CaptainService };
});
it("orders folders, handles nullable fields and clears references on delete", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { svc, db } = yield* setup;
      const a = yield* svc.createFolder({ name: "a", color: "red" });
      const b = yield* svc.createFolder({ name: "b" });
      yield* svc.updateFolder(a.id, { collapsed: true, color: null });
      yield* svc.reorderFolders([b.id, a.id]);
      yield* Effect.flip(svc.reorderFolders([a.id, a.id]));
      expect(yield* svc.listFolders()).toMatchObject([
        { name: "b" },
        { name: "a", color: null, collapsed: true },
      ]);
      yield* svc.setThreadFolder(root, a.id);
      yield* svc.deleteFolder(a.id);
      expect(db.query("SELECT folder_id FROM threads WHERE id='root'").get()).toEqual({
        folder_id: null,
      });
    }).pipe(Effect.provide(layer)),
  ));
it("rolls back invalid batches before publishing and respects open PR snapshots", () =>
  Effect.runPromise(
    Effect.gen(function* () {
      const { svc, db, events, captains } = yield* setup;
      yield* captains.promoteThread(root, { name: "A" });
      events.length = 0;
      yield* Effect.flip(
        svc.applyBulkAction({ action: "captain", threadIds: [crew, root], captainThreadId: root }),
      );
      expect(events).toHaveLength(0);
      expect(yield* captains.listCrewThreads(root)).toEqual([]);
      yield* svc.applyBulkAction({ action: "captain", threadIds: [crew], captainThreadId: root });
      expect(events).toContainEqual({ kind: "thread.captain.changed", threadId: root });
      yield* svc.setThreadPinned(root, true);
      yield* svc.setThreadTags(root, ["a", "b"]);
      yield* svc.applyBulkAction({ action: "tag", tag: "b", threadIds: [root, crew] });
      yield* svc.applyBulkAction({
        action: "tag",
        tag: "a",
        remove: true,
        threadIds: [root, crew],
      });
      expect(db.query("SELECT pinned,tags_json FROM threads WHERE id='root'").get()).toEqual({
        pinned: 1,
        tags_json: '["b"]',
      });
      yield* svc.applyBulkAction({ action: "settle", threadIds: [root, crew] });
      db.run(`INSERT INTO pr_watches(id,thread_id,project_id,repo,pr_number,url,status,last_snapshot_json,created_at,updated_at)
 VALUES ('pr','root','project','repo',1,'url','settled','{"state":"open"}','now','now')`);
      db.run("UPDATE threads SET snoozed_until='later' WHERE id='crew'");
      expect(yield* svc.archiveSettledWithoutOpenPrs()).toEqual([crew]);
      expect(db.query("SELECT snoozed_until FROM threads WHERE id='crew'").get()).toEqual({
        snoozed_until: null,
      });
      db.run(`UPDATE pr_watches SET last_snapshot_json='{"state":"merged"}'`);
      expect(yield* svc.archiveSettledWithoutOpenPrs()).toEqual([root]);
      yield* svc.applyBulkAction({ action: "delete", threadIds: [crew] });
      expect(yield* captains.listCrewThreads(root)).toEqual([]);
    }).pipe(Effect.provide(layer)),
  ));
