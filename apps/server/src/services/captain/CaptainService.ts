import type { Database } from "bun:sqlite";
import {
  CAPTAIN_STATUS_MAX_LENGTH,
  CaptainFacet,
  CaptainQuietRun,
  PromoteCaptainRequest,
  UpdateCaptainRequest,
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
import { makeCaptainActivity } from "./captainActivity.ts";
import { select, type Row, facet, hasCaptain, readCaptains } from "./captainStore.ts";

const requireCaptain = (db: Database, id: ThreadId) => {
  if (!hasCaptain(db, id)) invalid("Captain not found.");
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
const normalizeStatus = (text: string) => {
  const status = text.replace(/[\s\p{Cc}]+/gu, " ").trim();
  if (status.length > CAPTAIN_STATUS_MAX_LENGTH)
    invalid(`Status exceeds ${CAPTAIN_STATUS_MAX_LENGTH} characters.`);
  return status || null;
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
  const activity = yield* makeCaptainActivity(db, notify);
  const read = (id: ThreadId) => db.query<Row, [string]>(select + " WHERE thread_id=?").get(id);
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
                status: null,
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
    /** Leaves `updated_at` alone, so a status never reorders the sidebar. */
    setStatus: Effect.fn("CaptainService.setStatus")((id: ThreadId, text: string) =>
      attempt(() => {
        requireCaptain(db, id);
        const status = normalizeStatus(text);
        const { changes } = db
          .query("UPDATE thread_captains SET status=? WHERE thread_id=? AND status IS NOT ?")
          .run(status, id, status);
        if (changes > 0) notify(id);
        return status;
      }),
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
      attempt(() => readCaptains(db, id)[0] ?? null),
    ),
    listCaptains: Effect.fn("CaptainService.listCaptains")(() =>
      attempt(() => readCaptains(db)).pipe(Effect.flatMap(activity)),
    ),
    assignCrewThread: Effect.fn("CaptainService.assignCrewThread")(
      (owner: ThreadId, id: ThreadId) => assign(id, owner),
    ),
    unassignCrewThread: Effect.fn("CaptainService.unassignCrewThread")(
      (id: ThreadId, owner?: ThreadId) =>
        attempt(() => {
          if (owner && captainOf(db, id) !== owner) invalid("Crew does not belong to captain.");
          notify(assignCrew(db, id, null));
        }),
    ),
    listCrewThreads: Effect.fn("CaptainService.listCrewThreads")((id: ThreadId) =>
      attempt(() =>
        db
          .query<ThreadRow, [string]>(
            "SELECT *,NULL AS worker_title FROM threads WHERE captain_thread_id=? ORDER BY updated_at DESC,rowid DESC",
          )
          .all(id)
          .map(rowToThread),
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
