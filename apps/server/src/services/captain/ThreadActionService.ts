import { BulkThreadActionRequest } from "@scuttle/contracts";
import { ThreadId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { SqliteDatabase } from "../../persistence/Sqlite.ts";
import { EventBus } from "../EventBus.ts";
import { assignCrew } from "./CaptainService.ts";
import { attempt, captainOf, invalid, openWatch } from "./captainError.ts";

const tagsSchema = Schema.Array(Schema.NonEmptyString);
const make = Effect.gen(function* () {
  const { db } = yield* SqliteDatabase;
  const bus = yield* EventBus;
  const mutate = <T>(run: () => T) => attempt(() => db.transaction(run)());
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
      for (const threadId of owners) bus.publishSync({ kind: "thread.captain.changed", threadId });
    });
  return {
    setThreadPinned: Effect.fn("ThreadActionService.setThreadPinned")(
      (id: ThreadId, pinned: boolean) => bulk({ action: "pin", threadIds: [id], pinned }),
    ),
    setThreadTags: Effect.fn("ThreadActionService.setThreadTags")(
      (id: ThreadId, tags: readonly string[]) => mutate(() => setTags(id, tags)),
    ),
    setThreadSettled: Effect.fn("ThreadActionService.setThreadSettled")(
      (id: ThreadId, settled: boolean) => mutate(() => settle(id, settled)),
    ),
    applyBulkAction: Effect.fn("ThreadActionService.applyBulkAction")(bulk),
    archiveSettledWithoutOpenPrs: Effect.fn("ThreadActionService.archiveSettledWithoutOpenPrs")(
      () =>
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
export class ThreadActionService extends Context.Service<
  ThreadActionService,
  Effect.Success<typeof make>
>()("scuttle/server/ThreadActionService") {}
export const layer = Layer.effect(ThreadActionService, make);
