import type { Database } from "bun:sqlite";
import {
  AnswerThreadAskRequest,
  CreateThreadAskRequest,
  ThreadAsk,
  type ThreadAskStatus,
} from "@scuttle/contracts";
import { ThreadAskId, type ThreadId } from "@scuttle/shared/ids";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { SqliteDatabase } from "../../persistence/Sqlite.ts";
import { EventBus } from "../EventBus.ts";
import { attempt, captainOf, invalid, openWatch } from "./captainError.ts";

const columns = `id,thread_id AS threadId,source_turn_id AS sourceTurnId,crew_thread_id AS crewThreadId,
 kind,title,summary_bullets_json AS summaryBullets,options_json AS options,
 recommended_option_id AS recommendedOptionId,recommendation_reason AS recommendationReason,
 allow_free_text AS allowFreeText,status,selected_option_id AS selectedOptionId,
 free_text_answer AS freeTextAnswer,metadata_json AS metadataJson,created_at AS createdAt,resolved_at AS resolvedAt`;
type AskRow = { summaryBullets: string; options: string; allowFreeText: number };
const decode = (row: AskRow) =>
  Schema.decodeUnknownSync(ThreadAsk)({
    ...row,
    summaryBullets: JSON.parse(row.summaryBullets),
    options: JSON.parse(row.options),
    allowFreeText: !!row.allowFreeText,
  });

export const needsRows = (db: Database) =>
  db
    .query<
      {
        threadId: string | null;
        captain: string | null;
        asks: number;
        approvals: number;
        openPrs: number;
        reviewFindings: number;
      },
      []
    >(`
 WITH items(thread_id,category) AS (
 SELECT thread_id,1 FROM thread_asks WHERE status='pending'
 UNION ALL SELECT thread_id,2 FROM approvals WHERE status='pending'
 UNION ALL SELECT thread_id,3 FROM pr_watches WHERE ${openWatch}
 UNION ALL SELECT json_extract(r.summary_json,'$.threadId'),4 FROM review_findings f
 JOIN reviews r ON r.id=f.review_id WHERE json_extract(f.finding_json,'$.state')='open'
 )
 SELECT i.thread_id AS threadId,coalesce(c.thread_id,t.captain_thread_id) AS captain,
 sum(category=1) AS asks,sum(category=2) AS approvals,sum(category=3) AS openPrs,sum(category=4) AS reviewFindings
 FROM items i LEFT JOIN threads t ON t.id=i.thread_id LEFT JOIN thread_captains c ON c.thread_id=t.id
 GROUP BY i.thread_id`)
    .all();

export const totalNeeds = (row: ReturnType<typeof needsRows>[number]) =>
  row.asks + row.approvals + row.openPrs + row.reviewFindings;

const make = Effect.gen(function* () {
  const { db } = yield* SqliteDatabase;
  const bus = yield* EventBus;
  const notify = (ask: ThreadAsk) => {
    const owner = captainOf(db, ask.threadId);
    bus.publishSync({ kind: "thread.asks.changed", threadId: ask.threadId });
    if (owner) bus.publishSync({ kind: "thread.captain.changed", threadId: owner });
    return ask;
  };
  const list = (where: string, ...args: string[]) =>
    db
      .query<AskRow, string[]>(
        `SELECT ${columns} FROM thread_asks WHERE ${where} ORDER BY created_at,rowid`,
      )
      .all(...args)
      .map(decode);
  const createAsk = Effect.fn("ThreadAskService.createAsk")(
    (
      ...args:
        | [threadId: ThreadId, input: CreateThreadAskRequest]
        | [input: CreateThreadAskRequest & { readonly threadId: ThreadId }]
    ) =>
      attempt(() => {
        const threadId = args.length === 1 ? args[0].threadId : args[0];
        const a = Schema.decodeUnknownSync(CreateThreadAskRequest)(
          args.length === 1 ? args[0] : args[1],
        );
        captainOf(db, threadId);
        if (
          a.sourceTurnId &&
          !db.query("SELECT 1 FROM turns WHERE id=? AND thread_id=?").get(a.sourceTurnId, threadId)
        )
          invalid("Turn not found in thread.");
        if (
          a.crewThreadId &&
          (a.crewThreadId === threadId || captainOf(db, a.crewThreadId) !== threadId)
        )
          invalid("Crew thread does not belong to this captain.");
        const ids = new Set(a.options.map((o) => o.id));
        if (
          ids.size !== a.options.length ||
          (a.recommendedOptionId != null && !ids.has(a.recommendedOptionId))
        )
          invalid("Invalid ask options.");
        const row = db
          .query<AskRow, (string | number | null)[]>(`INSERT INTO thread_asks
 (id,thread_id,source_turn_id,crew_thread_id,kind,title,summary_bullets_json,options_json,recommended_option_id,recommendation_reason,allow_free_text,metadata_json,created_at)
 VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING ${columns}`)
          .get(
            ThreadAskId.make(crypto.randomUUID()),
            threadId,
            a.sourceTurnId ?? null,
            a.crewThreadId ?? null,
            a.kind,
            a.title,
            JSON.stringify(a.summaryBullets),
            JSON.stringify(a.options),
            a.recommendedOptionId ?? null,
            a.recommendationReason ?? null,
            Number(a.allowFreeText),
            a.metadataJson ?? null,
            new Date().toISOString(),
          );
        return notify(decode(row ?? invalid("Ask creation failed.")));
      }),
  );
  const resolveAsk = Effect.fn("ThreadAskService.resolveAsk")(
    (id: ThreadAskId, input: AnswerThreadAskRequest) =>
      attempt(() => {
        const a = Schema.decodeUnknownSync(AnswerThreadAskRequest)(input);
        const [ask] = list("id=? AND status='pending'", id);
        if (!ask) invalid("Pending ask not found.");
        const answer = a.action === "answer";
        if (answer) {
          if (!a.selectedOptionId && !a.freeTextAnswer?.trim()) invalid("Answer required.");
          if (a.selectedOptionId && !ask.options.some((o) => o.id === a.selectedOptionId))
            invalid("Unknown option.");
          if (a.freeTextAnswer && !ask.allowFreeText) invalid("Free text is disabled.");
        }
        const row = db
          .query<
            AskRow,
            (string | null)[]
          >(`UPDATE thread_asks SET status=?,selected_option_id=?,free_text_answer=?,resolved_at=?
 WHERE id=? AND status='pending' RETURNING ${columns}`)
          .get(
            answer ? "answered" : "dismissed",
            answer ? (a.selectedOptionId ?? null) : null,
            answer ? (a.freeTextAnswer ?? null) : null,
            new Date().toISOString(),
            id,
          );
        return notify(decode(row ?? invalid("Pending ask not found.")));
      }),
  );
  return {
    createAsk,
    resolveAsk,
    listAsks: Effect.fn("ThreadAskService.listAsks")(
      (id: ThreadId, status?: ThreadAskStatus, includeCrew = false) =>
        attempt(() => {
          const where = includeCrew
            ? "(thread_id=? OR thread_id IN (SELECT id FROM threads WHERE captain_thread_id=?))"
            : "thread_id=?";
          const ids = includeCrew ? [id, id] : [id];
          return status ? list(where + " AND status=?", ...ids, status) : list(where, ...ids);
        }),
    ),
    listCaptainPendingAsks: Effect.fn("ThreadAskService.listCaptainPendingAsks")((id: ThreadId) =>
      attempt(() =>
        list(
          "status='pending' AND (thread_id=? OR thread_id IN (SELECT id FROM threads WHERE captain_thread_id=?))",
          id,
          id,
        ),
      ),
    ),
    listGlobalPendingAsks: Effect.fn("ThreadAskService.listGlobalPendingAsks")(() =>
      attempt(() => list("status='pending'")),
    ),
    getNeedsYouCounts: Effect.fn("ThreadAskService.getNeedsYouCounts")(() =>
      attempt(() => {
        const counts = { total: 0, asks: 0, approvals: 0, openPrs: 0, reviewFindings: 0 };
        const byCaptain = new Map<string, number>();
        for (const row of needsRows(db)) {
          counts.asks += row.asks;
          counts.approvals += row.approvals;
          counts.openPrs += row.openPrs;
          counts.reviewFindings += row.reviewFindings;
          counts.total += totalNeeds(row);
          if (row.captain)
            byCaptain.set(row.captain, (byCaptain.get(row.captain) ?? 0) + totalNeeds(row));
        }
        return { ...counts, byCaptainThreadId: Object.fromEntries(byCaptain) };
      }),
    ),
  };
});
export class ThreadAskService extends Context.Service<
  ThreadAskService,
  Effect.Success<typeof make>
>()("scuttle/server/ThreadAskService") {}
export const layer = Layer.effect(ThreadAskService, make);
