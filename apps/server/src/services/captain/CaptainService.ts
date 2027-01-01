import type { Database } from "bun:sqlite";
import {
  CaptainFacet,
  CaptainCrewSummary,
  CaptainQuietRun,
  PromoteCaptainRequest,
  UpdateCaptainRequest,
  Thread,
} from "@scuttle/contracts";
import { resolveBotAvatar } from "@scuttle/shared/botAvatar";
import { ThreadId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { SqliteDatabase } from "../../persistence/Sqlite.ts";
import { EventBus } from "../EventBus.ts";
import { KeepAwakeService } from "../keepAwake.ts";
import { rowToThread, type ThreadRow } from "../threadStore.ts";
import { attempt, captainOf, invalid } from "./captainError.ts";
import { needsRows, totalNeeds } from "./ThreadAskService.ts";

const select = `SELECT thread_id AS threadId,name,avatar_json AS avatar,description,alias,visibility,
 drive_path AS drivePath,limits_json AS limits,default_model_stack_json AS defaultModelStack,
 check_in_interval_minutes AS checkInIntervalMinutes,pinned,legacy_agent_id AS legacyAgentId FROM thread_captains`;
type Row = {
  threadId: string;
  avatar: string;
  limits: string;
  defaultModelStack: string;
  pinned: number;
};
const facet = (row: Row) =>
  Schema.decodeUnknownSync(CaptainFacet)({
    ...row,
    avatar: JSON.parse(row.avatar),
    limits: JSON.parse(row.limits),
    defaultModelStack: JSON.parse(row.defaultModelStack),
    pinned: !!row.pinned,
  });
const requireCaptain = (db: Database, id: ThreadId) => {
  if (!db.query("SELECT 1 FROM thread_captains WHERE thread_id=?").get(id))
    invalid("Captain not found.");
};
export const assignCrew = (db: Database, id: ThreadId, owner: ThreadId | null) => {
  const previous = captainOf(db, id);
  if (owner) {
    requireCaptain(db, owner);
    if (owner === id || previous === id) invalid("A captain cannot be assigned as crew.");
  }
  db.query("UPDATE threads SET captain_thread_id=? WHERE id=?").run(owner, id);
  return previous;
};
const quietColumns =
  "id,thread_id AS threadId,source,summary,event_count AS eventCount,created_at AS createdAt";
type QuietInput = Pick<CaptainQuietRun, "source" | "summary"> & { eventCount?: number };

const make = Effect.gen(function* () {
  const { db } = yield* SqliteDatabase;
  const bus = yield* EventBus;
  const awake = yield* KeepAwakeService;
  const notify = (...ids: (ThreadId | null)[]) => {
    for (const threadId of new Set(ids))
      if (threadId) bus.publishSync({ kind: "thread.captain.changed", threadId });
  };
  const read = (id: ThreadId) => db.query<Row, [string]>(select + " WHERE thread_id=?").get(id);
  const summarize = (rows: Row[]) => {
    const needs = needsRows(db);
    const stats = db
      .query<
        { id: string; crewCount: number; workingCrewCount: number; digestPreview: string | null },
        []
      >(`
 SELECT c.thread_id AS id,count(t.id) AS crewCount,
 count(*) FILTER(WHERE json_extract(t.status_json,'$.kind')='running') AS workingCrewCount,
 (SELECT summary FROM captain_quiet_runs WHERE thread_id=c.thread_id ORDER BY created_at DESC,rowid DESC LIMIT 1) AS digestPreview
 FROM thread_captains c LEFT JOIN threads t ON t.captain_thread_id=c.thread_id GROUP BY c.thread_id`)
      .all();
    const summaries = new Map(
      stats.map((s) => [s.id, { ...s, ownNeedsYouCount: 0, crewNeedsYouCount: 0, openPrCount: 0 }]),
    );
    for (const row of needs) {
      const s = row.captain && summaries.get(row.captain);
      if (!s) continue;
      s.openPrCount += row.openPrs;
      if (row.threadId === row.captain) s.ownNeedsYouCount += totalNeeds(row);
      else s.crewNeedsYouCount += totalNeeds(row);
    }
    return rows.map((row) => ({
      threadId: ThreadId.make(row.threadId),
      captain: facet(row),
      captainSummary: Schema.decodeUnknownSync(CaptainCrewSummary)(summaries.get(row.threadId)),
    }));
  };
  const save = (id: ThreadId, patch: UpdateCaptainRequest, promote: boolean) =>
    attempt(() => {
      const result = db.transaction(() => {
        const previous = captainOf(db, id);
        const row = read(id);
        if (!row && !promote) invalid("Captain not found.");
        if (patch.description && [...patch.description].length > 140)
          invalid("Description exceeds 140 characters.");
        const c = Schema.decodeUnknownSync(CaptainFacet)({
          ...(row
            ? facet(row)
            : {
                avatar: { kind: "preset", ...resolveBotAvatar(null, id) },
                description: null,
                alias: null,
                visibility: "private",
                drivePath: "captains/" + id,
                limits: {
                  maxBudgetUsd: null,
                  maxTurns: null,
                  maxConcurrentCrew: 4,
                  allowedModels: [],
                },
                defaultModelStack: {},
                checkInIntervalMinutes: null,
                pinned: false,
                legacyAgentId: null,
              }),
          ...Schema.decodeUnknownSync(UpdateCaptainRequest)(patch),
        });
        if (previous && previous !== id) assignCrew(db, id, null);
        const now = new Date().toISOString();
        db.query(`INSERT INTO thread_captains(thread_id,name,avatar_json,description,alias,visibility,drive_path,limits_json,default_model_stack_json,check_in_interval_minutes,pinned,created_at,updated_at)
 VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?) ON CONFLICT(thread_id) DO UPDATE SET
 name=excluded.name,avatar_json=excluded.avatar_json,description=excluded.description,alias=excluded.alias,
 visibility=excluded.visibility,limits_json=excluded.limits_json,default_model_stack_json=excluded.default_model_stack_json,
 check_in_interval_minutes=excluded.check_in_interval_minutes,pinned=excluded.pinned,updated_at=excluded.updated_at`).run(
          id,
          c.name,
          JSON.stringify(c.avatar),
          c.description,
          c.alias,
          c.visibility,
          c.drivePath,
          JSON.stringify(c.limits),
          JSON.stringify(c.defaultModelStack),
          c.checkInIntervalMinutes,
          Number(c.pinned),
          now,
          now,
        );
        return { c, previous };
      })();
      notify(id, result.previous);
      return result.c;
    });
  const assign = (id: ThreadId, owner: ThreadId | null) =>
    attempt(() => notify(assignCrew(db, id, owner), owner));
  return {
    promoteThread: Effect.fn("CaptainService.promoteThread")(
      (id: ThreadId, input: PromoteCaptainRequest) => save(id, input, true),
    ),
    updateCaptain: Effect.fn("CaptainService.updateCaptain")(
      (id: ThreadId, patch: UpdateCaptainRequest) => save(id, patch, false),
    ),
    demoteThread: Effect.fn("CaptainService.demoteThread")((id: ThreadId) =>
      attempt(() => {
        db.transaction(() => {
          requireCaptain(db, id);
          db.query("UPDATE threads SET captain_thread_id=NULL WHERE captain_thread_id=?").run(id);
          db.query("DELETE FROM thread_captains WHERE thread_id=?").run(id);
        })();
        notify(id);
      }),
    ),
    getCaptain: Effect.fn("CaptainService.getCaptain")((id: ThreadId) =>
      attempt(() => {
        const row = read(id);
        return row ? (summarize([row])[0] ?? null) : null;
      }),
    ),
    listCaptains: Effect.fn("CaptainService.listCaptains")(() =>
      attempt(() =>
        summarize(
          db.query<Row, []>(select + " ORDER BY pinned DESC,updated_at DESC,rowid DESC").all(),
        ),
      ),
    ),
    assignCrewThread: Effect.fn("CaptainService.assignCrewThread")(
      (owner: ThreadId, id: ThreadId) => assign(id, owner),
    ),
    unassignCrewThread: Effect.fn("CaptainService.unassignCrewThread")((id: ThreadId) =>
      assign(id, null),
    ),
    listCrewThreads: Effect.fn("CaptainService.listCrewThreads")((id: ThreadId) =>
      attempt(() =>
        db
          .query<
            ThreadRow & {
              folder_id: string | null;
              tags_json: string;
              pinned: number;
              keep_awake: number;
              split_kind: string | null;
            },
            [string]
          >(
            "SELECT *,NULL AS worker_title FROM threads WHERE captain_thread_id=? ORDER BY updated_at DESC,rowid DESC",
          )
          .all(id)
          .map((row) =>
            Schema.decodeUnknownSync(Thread)({
              ...rowToThread(row),
              captainThreadId: id,
              tags: JSON.parse(row.tags_json),
              pinned: !!row.pinned,
              keepAwake: !!row.keep_awake,
              ...(row.folder_id ? { folderId: row.folder_id } : {}),
              ...(row.split_kind ? { splitKind: row.split_kind } : {}),
              ...(row.parent_thread_id ? { parentThreadId: row.parent_thread_id } : {}),
            }),
          ),
      ),
    ),
    recordQuietRun: Effect.fn("CaptainService.recordQuietRun")(
      (threadId: ThreadId, input: QuietInput) =>
        attempt(() => {
          requireCaptain(db, threadId);
          const run = Schema.decodeUnknownSync(CaptainQuietRun)({
            ...input,
            id: crypto.randomUUID(),
            threadId,
            eventCount: input.eventCount ?? 1,
            createdAt: new Date().toISOString(),
          });
          db.query(
            "INSERT INTO captain_quiet_runs(id,thread_id,source,summary,event_count,created_at) VALUES(?,?,?,?,?,?)",
          ).run(run.id, threadId, run.source, run.summary, run.eventCount, run.createdAt);
          notify(threadId);
          return run;
        }),
    ),
    listQuietRuns: Effect.fn("CaptainService.listQuietRuns")((id: ThreadId, limit = 50) =>
      attempt(() =>
        db
          .query(
            `SELECT ${quietColumns} FROM captain_quiet_runs WHERE thread_id=? ORDER BY created_at DESC,rowid DESC LIMIT ?`,
          )
          .all(id, Math.max(0, limit))
          .map((row) => Schema.decodeUnknownSync(CaptainQuietRun)(row)),
      ),
    ),
    setKeepAwake: Effect.fn("CaptainService.setKeepAwake")(function* (
      id: ThreadId,
      enabled: boolean,
    ) {
      yield* attempt(() => {
        if (
          !db.query("UPDATE threads SET keep_awake=? WHERE id=?").run(Number(enabled), id).changes
        )
          invalid("Thread not found.");
      });
      yield* enabled ? awake.acquire(id) : awake.release(id);
      notify(id);
    }),
  };
});
export class CaptainService extends Context.Service<CaptainService, Effect.Success<typeof make>>()(
  "scuttle/server/CaptainService",
) {}
export const layer = Layer.effect(CaptainService, make);
